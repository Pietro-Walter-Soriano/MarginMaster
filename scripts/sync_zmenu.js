#!/usr/bin/env node
/* MEDUZA · sync_zmenu.js — il secondo database Neon, quello dei dati grezzi della cassa ZMenu (D-269). Gira sul Pi.
 *   node scripts/sync_zmenu.js --schema     crea le tabelle (idempotente)
 *   node scripts/sync_zmenu.js --copia      copia zmenu_dato e zmenu_struttura dal database principale (upsert: si puo' ripetere)
 *   node scripts/sync_zmenu.js --confronta  conta le righe per (locale, tabella) su entrambi e dice se combaciano
 * Legge ZMENU_DATABASE_URL_UNPOOLED (nuovo) e DATABASE_URL_UNPOOLED (principale) da .env.local. Non cancella mai nulla dal principale. */
"use strict";
const fs = require("fs"), path = require("path");
const { Client } = require("pg");
const ROOT = path.join(__dirname, "..");
function env() {
  const o = {};
  for (const l of fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split("\n")) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(l.trim()); if (m) o[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return o;
}
const E = env(), arg = a => process.argv.includes(a);
const cli = u => { if (!u) { console.error("manca un URL in .env.local"); process.exit(1); } return new Client({ connectionString: u }); };

(async () => {
  const nuovo = cli(E.ZMENU_DATABASE_URL_UNPOOLED); await nuovo.connect();
  if (arg("--schema")) { await nuovo.query(fs.readFileSync(path.join(ROOT, "scripts", "schema_zmenu.sql"), "utf8")); console.log("schema ZMenu applicato"); }
  if (arg("--copia") || arg("--confronta")) {
    const vecchio = cli(E.DATABASE_URL_UNPOOLED); await vecchio.connect();
    if (arg("--copia")) {
      const s = await vecchio.query("SELECT tenant_id, tabella, colonne::text c, righe_n, campione::text p, agg FROM zmenu_struttura");
      for (const r of s.rows)
        await nuovo.query(`INSERT INTO zmenu_struttura (tenant_id, tabella, colonne, righe_n, campione, agg) VALUES ($1,$2,$3::jsonb,$4,$5::jsonb,$6)
          ON CONFLICT (tenant_id, tabella) DO UPDATE SET colonne = EXCLUDED.colonne, righe_n = EXCLUDED.righe_n, campione = EXCLUDED.campione, agg = EXCLUDED.agg`,
          [r.tenant_id, r.tabella, r.c, r.righe_n, r.p, r.agg]);
      console.log("struttura copiata:", s.rows.length, "tabelle");
      const t = await vecchio.query("SELECT DISTINCT tenant_id, tabella, lotto FROM zmenu_dato ORDER BY 1,2,3");
      let n = 0;
      for (const g of t.rows) {
        const r = await vecchio.query("SELECT chiave, dati::text d, ricevuto FROM zmenu_dato WHERE tenant_id=$1 AND tabella=$2 AND lotto=$3", [g.tenant_id, g.tabella, g.lotto]);
        for (let i = 0; i < r.rows.length; i += 500) {
          const p = r.rows.slice(i, i + 500);
          await nuovo.query(`INSERT INTO zmenu_dato (tenant_id, tabella, lotto, chiave, dati, ricevuto)
            SELECT $1,$2,$3,x.k,x.d::jsonb,x.r FROM unnest($4::text[],$5::text[],$6::timestamptz[]) AS x(k,d,r)
            ON CONFLICT (tenant_id, tabella, lotto, chiave) DO UPDATE SET dati = EXCLUDED.dati, ricevuto = EXCLUDED.ricevuto`,
            [g.tenant_id, g.tabella, g.lotto, p.map(x => x.chiave), p.map(x => x.d), p.map(x => x.ricevuto)]);
          n += p.length;
        }
      }
      console.log("dati copiati:", n, "righe in", t.rows.length, "lotti");
    }
    const q = "SELECT tenant_id, tabella, count(*)::int n, sum(pg_column_size(dati))::bigint b FROM zmenu_dato GROUP BY 1,2 ORDER BY 1,2";
    const a = (await vecchio.query(q)).rows, b = (await nuovo.query(q)).rows;
    const mb = new Map(b.map(r => [r.tenant_id + "/" + r.tabella, r]));
    let ko = 0;
    for (const r of a) { const x = mb.get(r.tenant_id + "/" + r.tabella); const ok = x && x.n === r.n && String(x.b) === String(r.b); if (!ok) ko++; console.log((ok ? "ok   " : "DIVERSO ") + r.tenant_id + "/" + r.tabella + "  principale " + r.n + "  nuovo " + (x ? x.n : 0)); }
    if (b.length !== a.length) { ko++; console.log("DIVERSO: tabelle in piu' o in meno nel nuovo"); }
    const sa = (await vecchio.query("SELECT count(*)::int n FROM zmenu_struttura")).rows[0].n, sb = (await nuovo.query("SELECT count(*)::int n FROM zmenu_struttura")).rows[0].n;
    console.log((sa === sb ? "ok   " : "DIVERSO ") + "zmenu_struttura " + sa + " / " + sb); if (sa !== sb) ko++;
    console.log(ko ? "NON COMBACIANO" : "COMBACIANO");
    await vecchio.end(); process.exitCode = ko ? 1 : 0;
  }
  await nuovo.end();
})().catch(e => { console.error("ERRORE:", e.message); process.exit(1); });
