#!/usr/bin/env node
/* MEDUZA · check_pos.js — la ricezione delle vendite dalla cassa ZMenu, /api/pos (D-218).
 *
 *   node scripts/check_pos.js     (PGlite in tmp/pglite; senza, la parte database si salta e lo dice)
 *
 * 1. Chiave: senza, sbagliata, troppo corta o di un altro locale = 401; la chiave decide il locale (mai il corpo).
 * 2. Forma: metodo, Content-Type, JSON, elenco, massimo 500, vendita senza id / data non valida = 400 e NIENTE scritto.
 * 3. Scrittura su Postgres vero: i totali tornano, giorno in ora italiana (23:30 del 31/10 e' il 31/10 anche se UTC e' dopo),
 *    la stessa vendita rimandata non raddoppia, se in cassa cambia il numero di righe non ne resta una vecchia,
 *    due locali con la stessa id di transazione restano separati, un lotto con una vendita sbagliata non scrive nemmeno le buone.
 * 4. Schema non applicato: 503 chiaro, non 502.
 */
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

const K_MED = "m".repeat(40), K_TUK = "t".repeat(40), K_CORTA = "corta";

async function main() {
  const dirPg = path.join(ROOT, "tmp", "pglite", "node_modules", "@electric-sql", "pglite");
  if (!fs.existsSync(dirPg)) { console.log("salto: PGlite non installato (npm i --prefix tmp/pglite @electric-sql/pglite@0.2.17)"); return; }
  const { PGlite } = require(dirPg);
  const pg = new PGlite();
  const q = async (t, p) => { const r = await pg.query(t, p || []); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; };
  globalThis.__meduza_pg__ = { query: q, connect: async () => ({ query: q, release() {} }) };
  process.env.DATABASE_URL = "postgres://pglite/prove";
  process.env.MEDUZA_POS_KEY_MEDUZA = K_MED;
  process.env.MEDUZA_POS_KEY_TUKA = K_TUK;
  process.env.MEDUZA_POS_KEY_CORTO = K_CORTA;
  const H = require(path.join(ROOT, "api", "_rotte", "pos.js"));

  async function chiama(metodo, corpo, opz) {
    opz = opz || {};
    const headers = {};
    if (opz.chiave !== null) headers.authorization = "Bearer " + (opz.chiave || K_MED);
    if (corpo !== undefined) headers["content-type"] = opz.ct || "application/json";
    const req = { method: metodo, url: "/api/pos", headers, body: corpo === undefined ? undefined : (typeof corpo === "string" ? corpo : JSON.stringify(corpo)) };
    let fine; const fatto = new Promise(f => { fine = f; });
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(b) { fine(b == null ? "" : b); } };
    await H(req, res);
    const b = await fatto; let json = null;
    try { json = b ? JSON.parse(b.toString()) : null; } catch (e) { json = null; }
    return { status: res.statusCode, json };
  }
  const V = (id, data, righe, extra) => Object.assign({
    id, date: data, netAmount: 10, finalAmount: 11,
    saleItems: righe || [{ itemId: "P1", quantity: 2, cost: 5.5, name: "MARGHERITA" }],
  }, extra || {});

  /* ---- 1. chiave (prima dello schema: l'autenticazione non tocca il database) ---- */
  ok((await chiama("GET", undefined, { chiave: null })).status === 401, "senza chiave: 401");
  ok((await chiama("GET", undefined, { chiave: "x".repeat(40) })).status === 401, "chiave sbagliata: 401");
  ok((await chiama("GET", undefined, { chiave: K_CORTA })).status === 401, "chiave sotto i 32 caratteri: mai valida, nemmeno se coincide");
  let r = await chiama("GET");
  ok(r.status === 200 && r.json.ok === true && r.json.locale === "meduza", "GET con la chiave di Meduza: dice «meduza»");
  r = await chiama("GET", undefined, { chiave: K_TUK });
  ok(r.status === 200 && r.json.locale === "tuka", "GET con la chiave di Tuka: dice «tuka»");
  ok((await chiama("PUT", {})).status === 405, "PUT: 405");

  /* ---- 2. forma ---- */
  ok((await chiama("POST", [V("1", "2026-10-31T12:00:00.000+01:00")], { ct: "text/plain" })).status === 415, "POST senza JSON: 415");
  ok((await chiama("POST", "{rotto")).status === 400, "JSON rotto: 400");
  ok((await chiama("POST", { id: "1" })).status === 400, "un oggetto al posto dell'elenco: 400");
  ok((await chiama("POST", new Array(501).fill(V("1", "2026-10-31T12:00:00Z")))).status === 400, "501 vendite: 400");
  r = await chiama("POST", []);
  ok(r.status === 200 && r.json.scritte === 0, "elenco vuoto: 200, niente da scrivere");

  /* ---- 4. schema non applicato: 503 chiaro ---- */
  r = await chiama("POST", [V("1", "2026-10-31T12:00:00.000+01:00")]);
  ok(r.status === 503 && /schema/.test(r.json.errore), "senza tabelle: 503 che parla di schema, non 502 (" + r.status + ")");

  const schema = fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8");
  await pg.exec(schema); await pg.exec(schema);
  ok(true, "schema.sql con vendita e vendita_riga si applica due volte (idempotente)");
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza', 'Meduza'), ('tuka', 'Tuka')");

  /* ---- 3. scrittura ---- */
  r = await chiama("POST", [
    V("100", "2026-10-31T23:30:00.000+01:00", [{ itemId: "P1", quantity: 2, cost: 5.5, name: "MARGHERITA" }, { itemId: "B1", quantity: 1, cost: 4, name: "BIRRA" }], { netAmount: 13.64, finalAmount: 15 }),
    V("101", "2026-11-01T01:15:00.000+01:00"),
  ]);
  ok(r.status === 200 && r.json.ricevute === 2 && r.json.scritte === 2 && r.json.righe === 3 && r.json.locale === "meduza", "due vendite, tre righe: 200 (" + JSON.stringify(r.json) + ")");
  let x = (await pg.query("SELECT id_transazione, giorno::text AS g, totale::text AS t, netto::text AS n, righe_n FROM vendita WHERE tenant_id='meduza' ORDER BY id_transazione")).rows;
  ok(x.length === 2 && x[0].g === "2026-10-31" && x[1].g === "2026-11-01", "il giorno e' quello italiano: 23:30 del 31/10 resta 31/10, 01:15 e' 1/11 (" + x.map(a => a.g).join(",") + ")");
  ok(x[0].t === "15.00" && x[0].n === "13.64" && x[0].righe_n === 2, "totale, netto e numero righe come mandati");
  let rg = (await pg.query("SELECT codice, quantita::text AS q, costo_unitario::text AS c FROM vendita_riga WHERE tenant_id='meduza' AND id_transazione='100' ORDER BY riga")).rows;
  ok(rg.length === 2 && rg[0].codice === "P1" && Number(rg[0].q) === 2 && Number(rg[0].c) === 5.5 && rg[1].codice === "B1", "le righe di cassa ci sono, nell'ordine");

  /* rimandare la stessa cosa non raddoppia */
  await chiama("POST", [V("100", "2026-10-31T23:30:00.000+01:00", [{ itemId: "P1", quantity: 2, cost: 5.5, name: "MARGHERITA" }, { itemId: "B1", quantity: 1, cost: 4, name: "BIRRA" }], { netAmount: 13.64, finalAmount: 15 })]);
  ok((await pg.query("SELECT count(*)::int AS c FROM vendita WHERE tenant_id='meduza'")).rows[0].c === 2
    && (await pg.query("SELECT count(*)::int AS c FROM vendita_riga WHERE tenant_id='meduza'")).rows[0].c === 3, "la stessa vendita rimandata non raddoppia (2 vendite, 3 righe)");

  /* in cassa e' cambiata: meno righe, importo diverso */
  await chiama("POST", [V("100", "2026-10-31T23:30:00.000+01:00", [{ itemId: "P1", quantity: 1, cost: 5.5, name: "MARGHERITA" }], { netAmount: 5, finalAmount: 5.5 })]);
  x = (await pg.query("SELECT totale::text AS t, righe_n FROM vendita WHERE tenant_id='meduza' AND id_transazione='100'")).rows[0];
  ok(x.t === "5.50" && x.righe_n === 1 && (await pg.query("SELECT count(*)::int AS c FROM vendita_riga WHERE tenant_id='meduza' AND id_transazione='100'")).rows[0].c === 1,
    "una vendita corretta in cassa si aggiorna e non lascia la riga che non c'e' piu'");

  /* la stessa id in due locali */
  await chiama("POST", [V("100", "2026-10-31T12:00:00Z", undefined, { finalAmount: 99 })], { chiave: K_TUK });
  ok((await pg.query("SELECT count(*)::int AS c FROM vendita WHERE id_transazione='100'")).rows[0].c === 2
    && (await pg.query("SELECT totale::text AS t FROM vendita WHERE tenant_id='meduza' AND id_transazione='100'")).rows[0].t === "5.50", "la stessa id in due locali: due vendite separate, quella di Meduza intatta");

  /* il locale lo decide la chiave: un campo `tenant` nel corpo non conta */
  await chiama("POST", [V("200", "2026-10-31T12:00:00Z", undefined, { tenant: "tuka", tenant_id: "tuka" })]);
  ok((await pg.query("SELECT tenant_id FROM vendita WHERE id_transazione='200'")).rows[0].tenant_id === "meduza", "un «tenant» scritto nel corpo viene ignorato: vale la chiave");

  /* un lotto con una vendita sbagliata non scrive nemmeno le buone */
  const prima = (await pg.query("SELECT count(*)::int AS c FROM vendita")).rows[0].c;
  r = await chiama("POST", [V("300", "2026-10-31T12:00:00Z"), { id: "301", date: "non e' una data", saleItems: [] }]);
  ok(r.status === 400 && (await pg.query("SELECT count(*)::int AS c FROM vendita")).rows[0].c === prima, "una data sbagliata nel lotto: 400 e nemmeno la vendita buona viene scritta");
  r = await chiama("POST", [{ date: "2026-10-31T12:00:00Z", saleItems: [] }]);
  ok(r.status === 400, "vendita senza id: 400");
  r = await chiama("POST", [V("400", "2026-10-31T12:00:00Z"), V("400", "2026-10-31T12:00:00Z", undefined, { finalAmount: 7 })]);
  ok(r.status === 200 && r.json.scritte === 1 && (await pg.query("SELECT totale::text AS t FROM vendita WHERE id_transazione='400' AND tenant_id='meduza'")).rows[0].t === "7.00", "la stessa vendita due volte nello stesso lotto: una riga sola, vale l'ultima");

  /* vendita senza righe (solo un importo) */
  r = await chiama("POST", [V("500", "2026-10-31T12:00:00Z", [])]);
  ok(r.status === 200 && r.json.righe === 0, "una transazione senza righe si scrive lo stesso");

  /* la cancellazione del locale porta via le sue vendite (ON DELETE CASCADE) */
  await pg.query("DELETE FROM tenant WHERE tenant_id='tuka'");
  ok((await pg.query("SELECT count(*)::int AS c FROM vendita WHERE tenant_id='tuka'")).rows[0].c === 0, "tolto un locale, spariscono le sue vendite");
}

main().then(() => {
  console.log("\n" + (n - ko) + "/" + n + " verifiche superate" + (ko ? ", " + ko + " FALLITE" : ""));
  process.exit(ko ? 1 : 0);
}).catch(e => { console.error("INTERROTTO:", e && e.stack || e); process.exit(1); });
