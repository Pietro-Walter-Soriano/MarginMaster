#!/usr/bin/env node
/* MEDUZA · cancella_massimi.js — one-shot (D-113, 11/10)
 *
 * Dal D-113 il «Massimo» del Benchmark e' il prezzo piu' alto pagato nel periodo: il massimo
 * scritto a mano (D-083, colonna prezzi_base.massimo) non si legge piu'. Walter, 11/10: «si,
 * cancellali dal DB». Questo script li toglie:
 *   - riga con un benchmark o un promemoria → resta, si azzera solo `massimo`;
 *   - riga col solo massimo (prezzo 0, nessuna nota) → si cancella, come fa /api/prezzi_base
 *     quando non resta niente;
 *   - ogni riga toccata entra nel registro (audit, D-074) nella STESSA transazione;
 *   - PRIMA di toccare il database, copia dei massimi in data/backup/ (input umano, non si
 *     rigenera da nessuna parte: e' l'unico modo di rimetterli).
 * Benchmark, unita', promemoria, `chi` e `aggiornato` non si toccano.
 *
 * Uso (sul Pi, dalla cartella del progetto, con .env.local caricato):
 *   node scripts/cancella_massimi.js --url="$DATABASE_URL_UNPOOLED"            # prova: elenca e basta
 *   node scripts/cancella_massimi.js --url="$DATABASE_URL_UNPOOLED" --applica  # copia + cancella
 * Idempotente: rilanciato, trova 0 massimi e non scrive niente.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const AUD = require(path.join(__dirname, "..", "api", "_lib", "audit.js"));

/* chi compare nel registro: l'assistenza, non un utente del locale */
const SESS = { utente: "cancella_massimi (D-113)", fonte: "env", livello: 1 };

/** I massimi del tenant. `cli`: un client pg (o PGlite) con query(testo, parametri). */
async function leggi(cli, tenant, perAggiornare) {
  const r = await cli.query(
    "SELECT chiave, prezzo, unita, note, massimo, chi, aggiornato FROM prezzi_base"
    + " WHERE tenant_id = $1 AND massimo IS NOT NULL ORDER BY chiave" + (perAggiornare ? " FOR UPDATE" : ""), [tenant]);
  return r.rows;
}
const restaQualcosa = r => Number(r.prezzo) > 0 || !!(r.note && String(r.note).trim());

/** Azzera i massimi in una transazione, registro compreso. Ritorna quante righe ha toccato. */
async function cancella(cli, tenant) {
  await cli.query("BEGIN");
  try {
    const righe = await leggi(cli, tenant, true);
    let azzerati = 0, cancellate = 0;
    for (const r of righe) {
      const campi = { massimo: { da: Number(r.massimo), a: null } };
      if (restaQualcosa(r)) {
        await cli.query("UPDATE prezzi_base SET massimo = NULL WHERE tenant_id = $1 AND chiave = $2", [tenant, r.chiave]);
        await AUD.scrivi(cli, tenant, SESS, { azione: "modifica", entita: "prezzi_base", chiave: r.chiave, etichetta: r.chiave, campi });
        azzerati++;
      } else {
        await cli.query("DELETE FROM prezzi_base WHERE tenant_id = $1 AND chiave = $2", [tenant, r.chiave]);
        await AUD.scrivi(cli, tenant, SESS, { azione: "cancella", entita: "prezzi_base", chiave: r.chiave, etichetta: r.chiave, campi });
        cancellate++;
      }
    }
    const resto = await leggi(cli, tenant, false);
    if (resto.length) throw new Error("dopo la cancellazione restano " + resto.length + " massimi: annullo");
    await cli.query("COMMIT");
    return { azzerati, cancellate };
  } catch (e) {
    await cli.query("ROLLBACK").catch(() => {});
    throw e;
  }
}

async function main() {
  const arg = k => { const a = process.argv.find(x => x.startsWith("--" + k + "=")); return a ? a.slice(k.length + 3) : null; };
  const url = arg("url");
  const APPLICA = process.argv.includes("--applica");
  const tenant = process.env.MEDUZA_TENANT || "meduza";
  if (!url) {
    console.error("manca --url=…  (sul Pi: set -a && . ./.env.local && set +a, poi --url=\"$DATABASE_URL_UNPOOLED\")");
    process.exit(1);
  }
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: url, max: 1,
    ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: true } });
  const cli = await pool.connect();
  try {
    const righe = await leggi(cli, tenant, false);
    const via = righe.filter(r => !restaQualcosa(r)).length;
    console.log("tenant " + tenant + ": " + righe.length + " massimi scritti a mano");
    for (const r of righe)
      console.log("  " + (restaQualcosa(r) ? "azzero  " : "cancello") + "  " + r.chiave + "  · massimo " + Number(r.massimo)
        + (Number(r.prezzo) > 0 ? "  · benchmark " + Number(r.prezzo) + " (resta)" : "") + (r.note ? "  · promemoria (resta)" : ""));
    if (!righe.length) { console.log("niente da fare."); return; }
    if (!APPLICA) {
      console.log("\nPROVA: niente scritto. " + (righe.length - via) + " righe da azzerare, " + via
        + " da cancellare (avevano solo il massimo). Per applicare: stesso comando con --applica");
      return;
    }
    const dir = path.join(__dirname, "..", "data", "backup");
    fs.mkdirSync(dir, { recursive: true });
    const quando = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const file = path.join(dir, "prezzi_base_massimi-" + quando + ".json");
    fs.writeFileSync(file, JSON.stringify({ tenant, quando: new Date().toISOString(), righe }, null, 2));
    console.log("\ncopia: " + path.relative(path.join(__dirname, ".."), file) + " (" + righe.length + " righe)");
    const esito = await cancella(cli, tenant);
    console.log("FATTO: " + esito.azzerati + " massimi azzerati (benchmark e promemoria restano), " + esito.cancellate
      + " righe cancellate; " + (esito.azzerati + esito.cancellate) + " voci nel registro. Massimi rimasti: 0.");
  } finally {
    cli.release();
    await pool.end();
  }
}

module.exports = { cancella, leggi };
if (require.main === module) main().catch(e => { console.error("ERRORE:", e.message); process.exit(1); });
