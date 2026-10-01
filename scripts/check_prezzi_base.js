#!/usr/bin/env node
/* MEDUZA · check_prezzi_base.js
 *
 * Verifica che ogni riga di prezzi_base sia coerente con i dati reali in riga+fattura:
 *   1. La chiave prodotto|fornitore trova almeno una riga fattura (nessun typo)
 *   2. L'unità salvata corrisponde a quella delle righe (case-insensitive)
 *   3. Il prezzo base cade nell'intervallo [min, max] dei prezzi unitari osservati
 *      (con tolleranza ±20%: copre variazioni stagionali senza essere cieco)
 *
 * Il range viene calcolato su DUE finestre:
 *   - Recente (GG_RECENTE giorni): quella su cui lavora impatto_reale e il cruscotto.
 *     Se la base cade fuori dal range recente → ❌ STOP (base disallineata dal mercato attuale).
 *   - Storico (tutto): mostrato come contesto. Se la base cade nel range storico ma fuori
 *     dal recente → ⚠️  avviso (prezzo cambiato di recente, base da aggiornare).
 *   Le due finestre usano la stessa formula totale/qty (D-057).
 *
 * Uso: node scripts/check_prezzi_base.js
 * Esce 0 se tutto ok, 1 se ci sono anomalie.
 *
 * Non usa dotenv: legge .env.local con lo stesso parser inline usato nel progetto.
 */

"use strict";

const fs   = require("fs");
const path = require("path");
const { Pool } = require("pg");

/* ---- lettura .env.local (stesso pattern di sync.js) ---- */
function leggiEnv(file) {
  const out = {};
  try {
    fs.readFileSync(file, "utf8").split("\n").forEach(riga => {
      const i = riga.indexOf("=");
      if (i < 1) return;
      const k = riga.slice(0, i).trim();
      const v = riga.slice(i + 1).trim().replace(/^['"]|['"]$/g, "");
      if (k) out[k] = v;
    });
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  return out;
}

const env    = { ...process.env, ...leggiEnv(path.join(__dirname, "..", ".env.local")) };
const dbUrl  = env.DATABASE_URL_UNPOOLED || env.DATABASE_URL;
const tenant = env.MEDUZA_TENANT || "meduza";
const TOL         = 0.20; /* ±20% di tolleranza sull'intervallo osservato */
const GG_RECENTE  = 365;  /* finestra "recente": stessa usata dal cruscotto di default */

if (!dbUrl) {
  console.error("DATABASE_URL_UNPOOLED non trovata in .env.local");
  process.exit(1);
}

const pool = new Pool({
  connectionString: dbUrl,
  max: 1,
  ssl: /localhost|127\.0\.0\.1/.test(dbUrl) ? false : { rejectUnauthorized: true },
});

async function main() {
  /* 1. Leggi tutte le righe di prezzi_base */
  const { rows: basi } = await pool.query(
    "SELECT chiave, prezzo, unita FROM prezzi_base WHERE tenant_id = $1 ORDER BY chiave",
    [tenant]
  );

  if (!basi.length) {
    console.log("prezzi_base: nessuna riga.");
    await pool.end();
    return;
  }

  let errori = 0;
  const righe = [];

  for (const b of basi) {
    /* Formato chiave: "prodotto|fornitore|unita" (3 segmenti dopo migrazione)
     * oppure "prodotto|fornitore" (2 segmenti, pre-migrazione).
     * Il primo "|" separa prodotto dal resto; il secondo (se presente) separa fornitore da UM. */
    const parti = b.chiave.split("|");
    if (parti.length < 2) {
      righe.push({ chiave: b.chiave, stato: "❌ chiave malformata (manca '|')" });
      errori++;
      continue;
    }
    const descrizione = parti[0];
    const fornitore   = parti[1];
    /* UM: terzo segmento se presente (post-migrazione), altrimenti vuoto */
    const umChiave    = parti.length >= 3 ? parti[2] : null;
    const baseNum     = Number(b.prezzo);

    /* 2. Statistiche dal DB per questa coppia — due finestre in parallelo.
     * Si usa totale/qty (prezzo effettivo pagato) — stessa formula di api/impatto_reale
     * e del notturno (build_reale.js). prezzo_unitario è il dichiarato in XML e può
     * essere in un'unità diversa (es. €/kg su un articolo venduto a cartone):
     * usarlo qui darebbe range e base in unità incompatibili → falsi STOP (D-057). */
    /* Avviso se chiave non ancora migrata al formato con UM */
    if (umChiave === null) {
      righe.push({ chiave: b.chiave, stato: "⚠️  chiave pre-migrazione (2 segmenti): esegui migrate_prezzi_base_um.js", base: baseNum });
      /* non è un errore bloccante: il check continua sul prodotto|fornitore */
    }

    const cutoffRecente = new Date();
    cutoffRecente.setDate(cutoffRecente.getDate() - GG_RECENTE);
    const cutoffStr = cutoffRecente.toISOString().slice(0, 10);

    const BASE_WHERE = `
      FROM riga r
      JOIN fattura f ON f.tenant_id = r.tenant_id AND f.id_sdi = r.id_sdi
      WHERE r.tenant_id   = $1
        AND r.descrizione = $2
        AND f.fornitore   = $3
        AND r.totale IS NOT NULL AND r.totale > 0
        AND r.qty   IS NOT NULL AND r.qty   > 0`;

    const [{ rows: statTot }, { rows: statRec }] = await Promise.all([
      pool.query(`
        SELECT
          COUNT(*)                             AS n,
          MIN(r.totale / r.qty)                AS pmin,
          MAX(r.totale / r.qty)                AS pmax,
          MODE() WITHIN GROUP (ORDER BY UPPER(TRIM(r.unita))) AS unita_moda
        ${BASE_WHERE}
      `, [tenant, descrizione, fornitore]),
      pool.query(`
        SELECT
          COUNT(*)                             AS n,
          MIN(r.totale / r.qty)                AS pmin,
          MAX(r.totale / r.qty)                AS pmax
        ${BASE_WHERE}
          AND f.data >= $4
      `, [tenant, descrizione, fornitore, cutoffStr]),
    ]);

    const s = statTot[0];
    const n = Number(s.n);

    if (!n) {
      /* Prova con regexp ~* per spazi multipli normalizzati: aiuta a diagnosticare
       * descrizioni con doppio spazio nel DB ma spazio singolo nella chiave. */
      const descNorm = descrizione.replace(/\s+/g, "\\s+");
      const { rows: simili } = await pool.query(`
        SELECT COUNT(*) AS n
        FROM riga r
        JOIN fattura f ON f.tenant_id = r.tenant_id AND f.id_sdi = r.id_sdi
        WHERE r.tenant_id = $1
          AND r.descrizione ~* $2
          AND f.fornitore  = $3
      `, [tenant, "^" + descNorm + "$", fornitore]);
      const nSim = Number(simili[0].n);
      const hint = nSim > 0
        ? " · ⚠️  trovate " + nSim + " righe con spazi diversi — forse doppio spazio nel DB (esegui fix_spada_chiave.js o correggi la chiave)"
        : "";
      righe.push({ chiave: b.chiave, stato: "❌ nessuna riga fattura trovata (typo?)" + hint, base: baseNum });
      errori++;
      continue;
    }

    const pminTot = Number(s.pmin);
    const pmaxTot = Number(s.pmax);
    const unitaModa = s.unita_moda || "(nessuna)";

    const nRec   = Number(statRec[0].n);
    const pminRec = nRec > 0 ? Number(statRec[0].pmin) : null;
    const pmaxRec = nRec > 0 ? Number(statRec[0].pmax) : null;

    /* Range di riferimento per la soglia: recente se disponibile, storico come fallback */
    const pmin = pminRec !== null ? pminRec : pminTot;
    const pmax = pmaxRec !== null ? pmaxRec : pmaxTot;

    const problemi = [];

    /* 3. Unità */
    if (!b.unita) {
      problemi.push("⚠️  unità non salvata in prezzi_base");
    } else if (b.unita.trim().toUpperCase() !== unitaModa.trim().toUpperCase()) {
      problemi.push("⚠️  unità salvata '" + b.unita + "' ≠ moda in fattura '" + unitaModa + "'");
    }

    /* 4. Intervallo con tolleranza — giudicato sul range RECENTE (stessa finestra di impatto_reale).
     * Se non ci sono acquisti nel periodo recente si usa il range storico come fallback (⚠️). */
    const sogliaBassa = pmin * (1 - TOL);
    const sogliaAlta  = pmax * (1 + TOL);
    if (baseNum < sogliaBassa || baseNum > sogliaAlta) {
      const finestraNota = nRec > 0 ? "ultimi " + GG_RECENTE + " gg" : "storico (nessun acquisto recente)";
      problemi.push("❌ base " + baseNum.toFixed(3) + " fuori dall'intervallo [" +
        pmin.toFixed(3) + "–" + pmax.toFixed(3) + "] ±" + (TOL * 100) + "% " +
        "(" + finestraNota + ", soglie: " + sogliaBassa.toFixed(3) + "–" + sogliaAlta.toFixed(3) + ")");
      errori++;
    }

    /* Nota contesto: mostra sempre quante righe totali e quante recenti, così
     * è sempre chiaro su quale finestra è calcolato il range.
     * Se storico ≠ recente (prezzi cambiati) aggiunge il range storico per contesto. */
    let notaStorico = "";
    if (nRec === 0) {
      /* fallback: nessun acquisto recente, range = storico intero */
      notaStorico = " · storico (nessun acquisto recente, " + n + " righe totali)";
    } else if (pminTot < pmin * 0.95 || pmaxTot > pmax * 1.05) {
      /* il range storico è più ampio del recente: prezzi cambiati nel tempo */
      notaStorico = " · storico " + pminTot.toFixed(3) + "–" + pmaxTot.toFixed(3)
        + " (" + n + " righe totali, " + nRec + " recenti)";
    } else {
      /* range stabile: storico e recente coincidono */
      notaStorico = " · " + n + " righe totali, " + nRec + " recenti";
    }

    const stato = problemi.length
      ? problemi.join(" · ") + notaStorico
      : "✅ ok  (range " + pmin.toFixed(3) + "–" + pmax.toFixed(3) + " " + unitaModa
        + ", base " + baseNum.toFixed(3) + notaStorico + ")";

    righe.push({ chiave: b.chiave, stato, righe_db: n });
  }

  /* Stampa */
  const maxLen = Math.max(...righe.map(r => r.chiave.length));
  righe.forEach(r => {
    console.log(r.chiave.padEnd(maxLen + 2) + r.stato);
  });

  console.log("\n" + (errori ? errori + " anomali" + (errori === 1 ? "a" : "e") + " su " + basi.length + " righe." : "Tutte le " + basi.length + " righe sono coerenti."));
  await pool.end();
  process.exit(errori > 0 ? 1 : 0);
}

main().catch(e => {
  console.error("Errore:", e.message);
  pool.end().catch(() => {});
  process.exit(1);
});
