#!/usr/bin/env node
/* MEDUZA · migrate_prezzi_base_um.js — one-shot
 *
 * Aggiorna le chiavi in prezzi_base dal formato vecchio "prodotto|fornitore"
 * al nuovo "prodotto|fornitore|unita".
 *
 * La chiave ora include l'unità perché lo stesso prodotto può essere acquistato
 * in unità diverse (es. MENTA IN VASO a PZ e a CF): senza UM le due serie nel
 * payload condividono la stessa chiave e mostrano la stessa base — sbagliato.
 *
 * Algoritmo:
 *   1. Per ogni riga in prezzi_base con chiave senza UM (due soli "|"):
 *   2. Cerca in riga+fattura la unita_moda (MODE) per quella descrizione+fornitore
 *   3. Se trovata: rinomina la chiave aggiungendo "|unita"
 *   4. Se non trovata (prodotto non più in fattura): rinomina con "|" (UM vuota)
 *      così la chiave resta valida e matcha le serie con UM mancante
 *
 * Idempotente: se la chiave ha già 3 segmenti (già migrata) la salta.
 *
 * Uso: node scripts/migrate_prezzi_base_um.js
 *      node scripts/migrate_prezzi_base_um.js --dry-run   (mostra senza applicare)
 */
"use strict";

const fs   = require("fs");
const path = require("path");
const { Pool } = require("pg");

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
  } catch (e) { if (e.code !== "ENOENT") throw e; }
  return out;
}

const env    = { ...process.env, ...leggiEnv(path.join(__dirname, "..", ".env.local")) };
const dbUrl  = env.DATABASE_URL_UNPOOLED || env.DATABASE_URL;
const tenant = env.MEDUZA_TENANT || "meduza";
const DRY    = process.argv.includes("--dry-run");

if (!dbUrl) { console.error("DATABASE_URL_UNPOOLED non trovata in .env.local"); process.exit(1); }

const pool = new Pool({
  connectionString: dbUrl, max: 1,
  ssl: /localhost|127\.0\.0\.1/.test(dbUrl) ? false : { rejectUnauthorized: true },
});

async function main() {
  const { rows: basi } = await pool.query(
    "SELECT chiave, prezzo, unita FROM prezzi_base WHERE tenant_id = $1 ORDER BY chiave",
    [tenant]
  );

  if (!basi.length) { console.log("prezzi_base: nessuna riga."); await pool.end(); return; }

  let migrati = 0, saltati = 0, nonTrovati = 0;

  for (const b of basi) {
    const parti = b.chiave.split("|");
    if (parti.length >= 3) {
      console.log("SKIP (già migrata):", b.chiave);
      saltati++;
      continue;
    }
    if (parti.length < 2) {
      console.log("SKIP (malformata):", b.chiave);
      saltati++;
      continue;
    }

    const descrizione = parti[0];
    const fornitore   = parti[1];

    /* Trova l'unità più comune (MODE) per questa coppia */
    const { rows: stat } = await pool.query(`
      SELECT MODE() WITHIN GROUP (ORDER BY UPPER(TRIM(r.unita))) AS unita_moda
      FROM riga r
      JOIN fattura f ON f.tenant_id = r.tenant_id AND f.id_sdi = r.id_sdi
      WHERE r.tenant_id   = $1
        AND r.descrizione = $2
        AND f.fornitore   = $3
        AND r.unita IS NOT NULL AND r.totale > 0 AND r.qty > 0
    `, [tenant, descrizione, fornitore]);

    const umModa = stat[0] && stat[0].unita_moda ? stat[0].unita_moda.trim() : "";
    const nuovaChiave = descrizione + "|" + fornitore + "|" + umModa;

    if (!umModa) nonTrovati++;

    console.log((DRY ? "[DRY] " : "") + "MIGRA: " + JSON.stringify(b.chiave)
      + " → " + JSON.stringify(nuovaChiave)
      + (umModa ? "" : " ⚠️  UM non trovata in fattura"));

    if (!DRY) {
      /* Verifica che la nuova chiave non esista già (caso raro: due voci con stessa
       * descrizione+fornitore ma UM diversa, una già migrata manualmente) */
      const { rows: esiste } = await pool.query(
        "SELECT 1 FROM prezzi_base WHERE tenant_id=$1 AND chiave=$2",
        [tenant, nuovaChiave]
      );
      if (esiste.length) {
        console.log("  ⚠️  chiave destinazione già presente — cancello la vecchia senza sovrascrivere");
        await pool.query("DELETE FROM prezzi_base WHERE tenant_id=$1 AND chiave=$2", [tenant, b.chiave]);
      } else {
        await pool.query(
          "UPDATE prezzi_base SET chiave=$1 WHERE tenant_id=$2 AND chiave=$3",
          [nuovaChiave, tenant, b.chiave]
        );
      }
    }
    migrati++;
  }

  console.log("\n" + (DRY ? "[DRY] " : "")
    + migrati + " migrat" + (migrati === 1 ? "a" : "e")
    + ", " + saltati + " già ok"
    + (nonTrovati ? ", " + nonTrovati + " ⚠️  senza UM in fattura" : ""));
  if (DRY) console.log("Riesegui senza --dry-run per applicare.");
  await pool.end();
}

main().catch(e => { console.error("Errore:", e.message); pool.end().catch(() => {}); process.exit(1); });
