#!/usr/bin/env node
/* MEDUZA · check_zmenu.js — la ricezione dei dati grezzi della cassa ZMenu, /api/zmenu (D-218).
 *
 *   node scripts/check_zmenu.js     (PGlite in tmp/pglite; senza, la parte database si salta e lo dice)
 *
 * 1. Chiave: senza, sbagliata, troppo corta o di un altro locale = 401; la chiave (ZMENU_<LOCALE>_KEY) decide il locale, mai il corpo.
 * 2. Forma: metodo, Content-Type, JSON, tipo, nomi, limiti; un lotto sbagliato = 400 e NIENTE scritto.
 * 3. Scrittura su Postgres vero: dati grezzi conservati com'erano (numeri, testi, null, nidificati, accenti), la stessa riga rimandata non
 *    raddoppia, `azzera` rifa' il lotto da zero (una riga tolta in cassa sparisce), due locali con la stessa chiave di riga restano separati,
 *    la struttura si aggiorna, la lettura (?vedi=…) vede solo il proprio locale.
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
  process.env.ZMENU_MEDUZA_KEY = K_MED;
  process.env.ZMENU_TUKA_KEY = K_TUK;
  process.env.ZMENU_CORTO_KEY = K_CORTA;
  process.env.ZMENU_BAR_LIDO_KEY = "b".repeat(40);
  const H = require(path.join(ROOT, "api", "_rotte", "zmenu.js"));

  async function chiama(metodo, corpo, opz) {
    opz = opz || {};
    const headers = {};
    if (opz.chiave !== null) headers.authorization = "Bearer " + (opz.chiave || K_MED);
    if (corpo !== undefined) headers["content-type"] = opz.ct || "application/json";
    const req = { method: metodo, url: opz.url || "/api/zmenu", headers, body: corpo === undefined ? undefined : (typeof corpo === "string" ? corpo : JSON.stringify(corpo)) };
    let fine; const fatto = new Promise(f => { fine = f; });
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(b) { fine(b == null ? "" : b); } };
    await H(req, res);
    const b = await fatto; let json = null;
    try { json = b ? JSON.parse(b.toString()) : null; } catch (e) { json = null; }
    return { status: res.statusCode, json };
  }
  const dati = (tabella, lotto, righe, azzera) => ({ tipo: "dati", tabella, lotto, azzera: azzera !== false, righe });
  const T = (id, extra) => ({ chiave: String(id), dati: Object.assign({ id, total_amount: 15.5, note: null, descrizione: "caffè — è già" }, extra || {}) });

  /* ---- 1. chiave ---- */
  ok((await chiama("GET", undefined, { chiave: null })).status === 401, "senza chiave: 401");
  ok((await chiama("GET", undefined, { chiave: "x".repeat(40) })).status === 401, "chiave sbagliata: 401");
  ok((await chiama("GET", undefined, { chiave: K_CORTA })).status === 401, "chiave sotto i 32 caratteri: mai valida, nemmeno se coincide");
  let r = await chiama("GET");
  ok(r.status === 200 && r.json.ok === true && r.json.locale === "meduza", "GET con la chiave di Meduza: dice «meduza»");
  r = await chiama("GET", undefined, { chiave: K_TUK });
  ok(r.status === 200 && r.json.locale === "tuka", "GET con la chiave di Tuka: dice «tuka»");
  r = await chiama("GET", undefined, { chiave: "b".repeat(40) });
  ok(r.status === 200 && r.json.locale === "bar_lido", "ZMENU_BAR_LIDO_KEY → locale «bar_lido»");
  ok((await chiama("PUT", {})).status === 405, "PUT: 405");

  /* ---- 2. forma ---- */
  ok((await chiama("POST", dati("transactions", "2026-10-31", [T(1)]), { ct: "text/plain" })).status === 415, "POST senza JSON: 415");
  ok((await chiama("POST", "{rotto")).status === 400, "JSON rotto: 400");
  ok((await chiama("POST", [])).status === 400, "un elenco al posto dell'oggetto: 400");
  ok((await chiama("POST", { tipo: "boh" })).status === 400, "tipo sconosciuto: 400");
  ok((await chiama("POST", dati("tabella con spazi", "2026-10-31", [T(1)]))).status === 400, "nome tabella con spazi: 400");
  ok((await chiama("POST", dati("t; DROP TABLE x", "2026-10-31", [T(1)]))).status === 400, "nome tabella con punto e virgola: 400");
  ok((await chiama("POST", dati("transactions", "ieri sera", [T(1)]))).status === 400, "lotto non valido: 400");
  ok((await chiama("POST", dati("transactions", "2026-10-31", new Array(1001).fill(0).map((_, i) => T(i))))).status === 400, "1001 righe: 400");
  ok((await chiama("POST", dati("transactions", "2026-10-31", [{ chiave: "", dati: {} }]))).status === 400, "riga senza chiave: 400");
  ok((await chiama("POST", dati("transactions", "2026-10-31", [{ chiave: "1", dati: [1, 2] }]))).status === 400, "dati non oggetto: 400");
  ok((await chiama("POST", { tipo: "struttura", tabelle: [] })).status === 400, "struttura senza tabelle: 400");

  /* ---- 4. schema non applicato ---- */
  r = await chiama("POST", dati("transactions", "2026-10-31", [T(1)]));
  ok(r.status === 503 && /schema/.test(r.json.errore), "senza tabelle: 503 che parla di schema, non 502 (" + r.status + ")");
  r = await chiama("GET", undefined, { url: "/api/zmenu?vedi=riepilogo" });
  ok(r.status === 503, "anche la lettura: 503 senza schema (" + r.status + ")");

  const schema = fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8");
  await pg.exec(schema); await pg.exec(schema);
  ok(true, "schema.sql con zmenu_dato e zmenu_struttura si applica due volte (idempotente)");
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza', 'Meduza'), ('tuka', 'Tuka')");

  /* ---- 3. scrittura ---- */
  r = await chiama("POST", dati("transactions", "2026-10-31", [T(100, { trans_date: "2026-10-31T23:30:00", annidato: { a: [1, 2, { b: null }] } }), T(101)]));
  ok(r.status === 200 && r.json.scritte === 2 && r.json.locale === "meduza", "due righe grezze: 200 (" + JSON.stringify(r.json) + ")");
  let x = (await pg.query("SELECT chiave, dati FROM zmenu_dato WHERE tenant_id='meduza' AND tabella='transactions' ORDER BY chiave")).rows;
  ok(x.length === 2 && x[0].dati.total_amount === 15.5 && x[0].dati.trans_date === "2026-10-31T23:30:00", "le colonne utili restano com'erano: numero e data");
  ok(!("note" in x[0].dati) && !("descrizione" in x[0].dati) && !("annidato" in x[0].dati), "transactions: i valori vuoti e le colonne fuori elenco non si conservano");

  /* una tabella FUORI elenco resta grezza: null, accenti e nidificato com'erano */
  await chiama("POST", dati("groups", "anagrafica", [{ chiave: "1", dati: { id: 1, description: "caffè — è già", nota: null, annidato: { a: [1, 2, { b: null }] } } }]));
  const gr = (await pg.query("SELECT dati FROM zmenu_dato WHERE tenant_id='meduza' AND tabella='groups'")).rows[0].dati;
  ok(gr.nota === null && gr.description === "caffè — è già" && JSON.stringify(gr.annidato) === '{"a":[1,2,{"b":null}]}', "una tabella fuori elenco resta GREZZA: null, accenti e nidificato com'erano");

  /* ---- alleggerire: scontrini annullati, colonne tecniche, righe orfane ---- */
  const RIGA = (tid, art, extra) => ({ chiave: tid + "-" + art, dati: Object.assign({ transaction_id: tid, article_id: art, price: 5, qty_weight: 1, rt_serialnumber: "XYZ", alvolo_hash: 7, foxmenu_orders_count: 1, delete_operator_id: null }, extra || {}) });
  r = await chiama("POST", dati("transactions", "2026-12-01", [
    T(1), T(2, { delete_operator_id: 4 }), T(3, { rt_serialnumber: "tecnico", alvolo_code: "x", foxmenu_tad_customer_phone: "333" })]));
  ok(r.status === 200 && r.json.scritte === 2 && r.json.scartate === 1, "uno scontrino annullato (delete_operator_id) non si conserva: scritte 2, scartate 1 (" + JSON.stringify(r.json) + ")");
  x = (await pg.query("SELECT chiave, dati FROM zmenu_dato WHERE tenant_id='meduza' AND tabella='transactions' AND lotto='2026-12-01' ORDER BY chiave")).rows;
  ok(x.map(a => a.chiave).join() === "1,3" && !("rt_serialnumber" in x[1].dati) && !("alvolo_code" in x[1].dati) && !("foxmenu_tad_customer_phone" in x[1].dati), "colonne tecniche e dati cliente non entrano mai (stampante fiscale, integrazioni, telefono)");
  r = await chiama("POST", dati("trans_articles", "2026-12-01", [RIGA(1, 10), RIGA(2, 11), RIGA(3, 12, { delete_operator_id: 4 }), RIGA(3, 13)]));
  x = (await pg.query("SELECT chiave, dati FROM zmenu_dato WHERE tenant_id='meduza' AND tabella='trans_articles' AND lotto='2026-12-01' ORDER BY chiave")).rows;
  ok(x.map(a => a.chiave).join() === "1-10,3-13", "righe: via quella stornata (3-12) e quella di uno scontrino annullato (2-11) (" + x.map(a => a.chiave).join() + ")");
  ok(x[0].dati.price === 5 && x[0].dati.article_id === 10 && !("rt_serialnumber" in x[0].dati) && !("alvolo_hash" in x[0].dati) && !("delete_operator_id" in x[0].dati), "della riga restano le colonne utili, senza le tecniche e senza i vuoti");
  r = await chiama("POST", dati("trans_articles", "2026-12-09", [RIGA(77, 1)]));
  ok(r.status === 200 && r.json.scritte === 1, "giorno senza scontrini ancora arrivati: le righe non si scartano (meglio una in piu' che una vendita persa)");

  /* ---- compattare cio' che e' GIA' conservato (arrivato prima del filtro) ---- */
  await pg.query(`INSERT INTO zmenu_dato (tenant_id, tabella, lotto, chiave, dati) VALUES
    ('meduza','transactions','2026-12-05','1','{"id":1,"total_amount":9,"rt_serialnumber":"x","note":null}'),
    ('meduza','transactions','2026-12-05','2','{"id":2,"total_amount":8,"delete_operator_id":4}'),
    ('meduza','trans_articles','2026-12-05','1-1','{"transaction_id":1,"price":9,"alvolo_hash":3,"delete_operator_id":null}'),
    ('meduza','trans_articles','2026-12-05','2-1','{"transaction_id":2,"price":8,"alvolo_hash":3}')`);
  r = await chiama("POST", { tipo: "compatta", tabella: "transactions", lotti: ["2026-12-05"] });
  ok(r.status === 200 && r.json.prima === 2 && r.json.scritte === 1 && r.json.scartate === 1, "compatta transactions: 2 righe prima, 1 dopo (" + JSON.stringify(r.json) + ")");
  r = await chiama("POST", { tipo: "compatta", tabella: "trans_articles", lotti: ["2026-12-05"] });
  ok(r.status === 200 && r.json.prima === 2 && r.json.scritte === 1, "compatta trans_articles: via la riga dello scontrino annullato");
  x = (await pg.query("SELECT dati FROM zmenu_dato WHERE tenant_id='meduza' AND lotto='2026-12-05' AND tabella='transactions'")).rows;
  ok(x.length === 1 && JSON.stringify(x[0].dati) === '{"id":1,"total_amount":9}', "...e lo scontrino rimasto e' snello: " + JSON.stringify(x[0] && x[0].dati));
  r = await chiama("POST", { tipo: "compatta", tabella: "groups", lotti: ["anagrafica"] });
  ok(r.status === 200 && r.json.saltata === true && (await pg.query("SELECT count(*)::int AS c FROM zmenu_dato WHERE tabella='groups'")).rows[0].c === 1, "compatta su una tabella fuori elenco: non tocca niente");
  ok((await chiama("POST", { tipo: "compatta", tabella: "transactions", lotti: [] })).status === 400, "compatta senza lotti: 400");
  ok((await chiama("POST", { tipo: "compatta", tabella: "a b", lotti: ["2026-12-05"] })).status === 400, "compatta con tabella non valida: 400");

  /* ---- il tetto di spazio ---- */
  process.env.ZMENU_MAX_MB = "0.001";
  r = await chiama("POST", dati("transactions", "2026-12-20", [T(1)]));
  ok(r.status === 507 && /spazio/.test(r.json.errore), "sopra il tetto (ZMENU_MAX_MB) i dati nuovi si rifiutano: 507");
  r = await chiama("POST", { tipo: "compatta", tabella: "transactions", lotti: ["2026-12-05"] });
  ok(r.status === 200, "ma compattare funziona anche a database pieno (libera spazio)");
  r = await chiama("POST", { tipo: "struttura", tabelle: [{ tabella: "x", colonne: [], righe_n: 1, campione: [] }] });
  ok(r.status === 200, "e la struttura passa (e' piccola)");
  delete process.env.ZMENU_MAX_MB;
  r = await chiama("POST", dati("transactions", "2026-12-20", [T(1)]));
  ok(r.status === 200, "senza tetto impostato, nessun limite");
  r = await chiama("GET", undefined, { url: "/api/zmenu?vedi=spazio" });
  ok(r.status === 200 && typeof r.json.database_mb === "number" && Array.isArray(r.json.per_tabella) && r.json.tetto_zmenu_mb === null, "vedi=spazio: dimensione del database e peso per tabella");
  await pg.query("DELETE FROM zmenu_dato WHERE lotto IN ('2026-12-01','2026-12-05','2026-12-09','2026-12-20') OR tabella='groups'");
  await pg.query("DELETE FROM zmenu_struttura WHERE tabella='x'");
  x = (await pg.query("SELECT chiave, dati FROM zmenu_dato WHERE tenant_id='meduza' AND tabella='transactions' ORDER BY chiave")).rows;

  await chiama("POST", dati("transactions", "2026-10-31", [T(100), T(101)]));
  ok((await pg.query("SELECT count(*)::int AS c FROM zmenu_dato WHERE tenant_id='meduza'")).rows[0].c === 2, "le stesse righe rimandate non raddoppiano");

  await chiama("POST", dati("transactions", "2026-10-31", [T(100, { total_amount: 9 })], false));
  x = (await pg.query("SELECT dati FROM zmenu_dato WHERE tenant_id='meduza' AND chiave='100'")).rows[0];
  ok(x.dati.total_amount === 9 && (await pg.query("SELECT count(*)::int AS c FROM zmenu_dato WHERE tenant_id='meduza'")).rows[0].c === 2, "senza azzera: la riga si aggiorna e l'altra resta");

  await chiama("POST", dati("transactions", "2026-10-31", [T(100)]));         // azzera: true (predefinito)
  ok((await pg.query("SELECT count(*)::int AS c FROM zmenu_dato WHERE tenant_id='meduza' AND tabella='transactions'")).rows[0].c === 1, "con azzera il giorno si rifa' da zero: la riga tolta in cassa sparisce");

  await chiama("POST", dati("transactions", "2026-11-01", [T(200)]));
  ok((await pg.query("SELECT count(*)::int AS c FROM zmenu_dato WHERE tenant_id='meduza' AND tabella='transactions'")).rows[0].c === 2, "un altro giorno non tocca il primo");

  r = await chiama("POST", dati("transactions", "2026-10-31", [T(100)]), { chiave: K_TUK });
  ok(r.json.locale === "tuka" && (await pg.query("SELECT count(*)::int AS c FROM zmenu_dato WHERE chiave='100'")).rows[0].c === 2, "la stessa chiave di riga in due locali: due righe separate");
  await chiama("POST", dati("transactions", "2026-10-31", [], true), { chiave: K_TUK });
  ok((await pg.query("SELECT count(*)::int AS c FROM zmenu_dato WHERE tenant_id='meduza' AND chiave='100'")).rows[0].c === 1, "azzerare Tuka non tocca Meduza");

  r = await chiama("POST", dati("transactions", "2026-11-02", [T(300), T(300, { total_amount: 1 })]));
  ok(r.status === 200 && r.json.scritte === 1 && (await pg.query("SELECT dati FROM zmenu_dato WHERE chiave='300' AND tenant_id='meduza'")).rows[0].dati.total_amount === 1, "la stessa chiave due volte nella richiesta: una riga, vale l'ultima");

  const prima = (await pg.query("SELECT count(*)::int AS c FROM zmenu_dato")).rows[0].c;
  r = await chiama("POST", dati("articles", "anagrafica", [T(1), { chiave: "", dati: {} }]));
  ok(r.status === 400 && (await pg.query("SELECT count(*)::int AS c FROM zmenu_dato")).rows[0].c === prima, "una riga sbagliata nel lotto: 400 e nemmeno quelle buone vengono scritte");

  /* struttura */
  r = await chiama("POST", { tipo: "struttura", tabelle: [
    { tabella: "transactions", colonne: [{ nome: "id", tipo: "int" }, { nome: "total_amount", tipo: "decimal" }], righe_n: 120345, campione: [{ id: 1 }] },
    { tabella: "dbo.articles", colonne: [], righe_n: 40, campione: [] }] });
  ok(r.status === 200 && r.json.scritte === 2, "struttura di due tabelle: 200");
  await chiama("POST", { tipo: "struttura", tabelle: [{ tabella: "transactions", colonne: [{ nome: "id", tipo: "bigint" }], righe_n: 120400, campione: [] }] });
  x = (await pg.query("SELECT colonne, righe_n::text AS n FROM zmenu_struttura WHERE tenant_id='meduza' AND tabella='transactions'")).rows[0];
  ok(x.n === "120400" && x.colonne[0].tipo === "bigint", "rimandare la struttura la aggiorna");
  ok((await chiama("POST", { tipo: "struttura", tabelle: [{ tabella: "no spazi", colonne: [] }] })).status === 400, "struttura con nome non valido: 400");

  /* lettura: si vede quello che e' arrivato, solo del proprio locale */
  r = await chiama("GET", undefined, { url: "/api/zmenu?vedi=riepilogo" });
  const tr = (r.json.tabelle || []).find(t => t.tabella === "transactions");
  ok(r.status === 200 && tr && tr.righe === 3 && tr.lotti === 3 && tr.primo === "2026-10-31" && tr.ultimo === "2026-11-02", "riepilogo: tabella, righe, lotti, primo e ultimo giorno (" + JSON.stringify(tr) + ")");
  r = await chiama("GET", undefined, { url: "/api/zmenu?vedi=riepilogo" , chiave: K_TUK });
  ok(r.status === 200 && r.json.tabelle.length === 0, "Tuka non vede nulla di Meduza (ha azzerato il suo)");
  r = await chiama("GET", undefined, { url: "/api/zmenu?vedi=struttura&tabella=transactions" });
  ok(r.status === 200 && r.json.tabelle.length === 1 && r.json.tabelle[0].righe_n === 120400, "struttura di una tabella");
  r = await chiama("GET", undefined, { url: "/api/zmenu?vedi=dati&tabella=transactions&lotto=2026-10-31&limit=5" });
  ok(r.status === 200 && r.json.righe.length === 1 && r.json.righe[0].dati.id === 100, "dati di una tabella e di un giorno");
  r = await chiama("GET", undefined, { url: "/api/zmenu?vedi=dati&tabella=transactions&chiavi=200,999" });
  ok(r.status === 200 && r.json.righe.length === 1 && r.json.righe[0].chiave === "200", "chiavi=…: solo le righe chieste (quelle che esistono)");
  ok((await chiama("GET", undefined, { url: "/api/zmenu?vedi=dati" })).status === 400, "dati senza tabella: 400");
  ok((await chiama("GET", undefined, { url: "/api/zmenu?vedi=dati&tabella=a%20b" })).status === 400, "dati con nome tabella non valido: 400");
  ok((await chiama("GET", undefined, { url: "/api/zmenu?vedi=boh" })).status === 400, "vedi sconosciuto: 400");

  /* tolto un locale, spariscono i suoi dati */
  await pg.query("DELETE FROM tenant WHERE tenant_id='tuka'");
  ok((await pg.query("SELECT count(*)::int AS c FROM zmenu_dato WHERE tenant_id='tuka'")).rows[0].c === 0, "tolto un locale, spariscono i suoi dati");
}

main().then(() => {
  console.log("\n" + (n - ko) + "/" + n + " verifiche superate" + (ko ? ", " + ko + " FALLITE" : ""));
  process.exit(ko ? 1 : 0);
}).catch(e => { console.error("INTERROTTO:", e && e.stack || e); process.exit(1); });
