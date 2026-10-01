#!/usr/bin/env node
/* MEDUZA · fix_spada_chiave.js — one-shot
 *
 * La chiave "SPADA AFF TRANCI ARCO ORO 1,2/1,8|DAC SPA" è stata inserita con
 * uno spazio singolo prima di "1,2/1,8", mentre nel DB (tabella riga) la
 * descrizione ha un DOPPIO SPAZIO ("SPADA AFF TRANCI ARCO ORO  1,2/1,8").
 * Questo causa righe=0 in api/impatto_reale e in check_prezzi_base.
 *
 * Uso: node scripts/fix_spada_chiave.js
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
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  return out;
}

const env    = { ...process.env, ...leggiEnv(path.join(__dirname, "..", ".env.local")) };
const dbUrl  = env.DATABASE_URL_UNPOOLED || env.DATABASE_URL;
const tenant = env.MEDUZA_TENANT || "meduza";

if (!dbUrl) {
  console.error("DATABASE_URL_UNPOOLED non trovata in .env.local");
  process.exit(1);
}

const pool = new Pool({
  connectionString: dbUrl,
  max: 1,
  ssl: /localhost|127\.0\.0\.1/.test(dbUrl) ? false : { rejectUnauthorized: true },
});

const VECCHIA = "SPADA AFF TRANCI ARCO ORO 1,2/1,8|DAC SPA";   /* spazio singolo */
const NUOVA   = "SPADA AFF TRANCI ARCO ORO  1,2/1,8|DAC SPA";  /* doppio spazio */

async function main() {
  /* Verifica che la riga con la chiave VECCHIA esista */
  const { rows: prima } = await pool.query(
    "SELECT chiave, prezzo, unita FROM prezzi_base WHERE tenant_id = $1 AND chiave = $2",
    [tenant, VECCHIA]
  );
  if (!prima.length) {
    console.log("Chiave con spazio singolo non trovata — verifica già applicata o chiave diversa.");
    /* Controlla anche la chiave nuova */
    const { rows: nuovaEsiste } = await pool.query(
      "SELECT chiave FROM prezzi_base WHERE tenant_id = $1 AND chiave = $2",
      [tenant, NUOVA]
    );
    if (nuovaEsiste.length) {
      console.log("✅ Chiave con doppio spazio già presente — nessuna azione necessaria.");
    } else {
      console.log("⚠️  Nessuna delle due chiavi trovata. Controlla con check_prezzi_base.js.");
    }
    await pool.end();
    return;
  }

  const riga = prima[0];
  console.log("Trovata chiave da correggere:");
  console.log("  chiave  :", JSON.stringify(riga.chiave));
  console.log("  prezzo  :", riga.prezzo);
  console.log("  unita   :", riga.unita);

  /* Aggiorna la chiave */
  const { rowCount } = await pool.query(
    "UPDATE prezzi_base SET chiave = $1 WHERE tenant_id = $2 AND chiave = $3",
    [NUOVA, tenant, VECCHIA]
  );

  if (rowCount === 1) {
    console.log("\n✅ Chiave aggiornata: spazio singolo → doppio spazio.");
    console.log("   Ora impatto_reale e check_prezzi_base trovano le righe fattura.");
  } else {
    console.error("⚠️  UPDATE ha toccato " + rowCount + " righe — verifica manualmente.");
  }

  await pool.end();
}

main().catch(e => {
  console.error("Errore:", e.message);
  pool.end().catch(() => {});
  process.exit(1);
});
