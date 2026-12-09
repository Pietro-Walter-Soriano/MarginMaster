/* Confronto prezzi: dati sintetici, rotta reale con DB simulato e vista in JSDOM. */
"use strict";
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { JSDOM } = require("jsdom");
const A = require("../api/_lib/auth.js"), DB = require("../api/_lib/db.js");
const { confronta } = require("../api/_lib/confronto_locali.js");
const handler = require("../api/_rotte/confronto_locali.js");
const riga = (tenant_id, descrizione, unita, qty, totale, extra = {}) => ({ tenant_id, descrizione, unita, qty, totale, ...extra });
const coppia = (nome, tu = {}, me = {}) => [riga("tuka", nome, "PZ", 1, 4, tu), riga("meduza", nome, "PZ", 1, 5, me)];
const righe = [
  riga("tuka", "  Caffè   grani ", "g", 1000, 12, { fornitore: "Torrefazione A", piva: "IT01" }),
  riga("tuka", "CAFFÈ GRANI", "KGM", 3, 24, { fornitore: "Torrefazione B", piva: "IT02" }),
  riga("meduza", "Caffè grani", "KG", 2, 24, { fornitore: "Torrefazione C", piva: "IT03" }),
  riga("tuka", "Caffè grani", "KG", 500, 0.05),
  riga("terzo", "Caffè grani", "KG", 1, 100),
  riga("meduza", "Caffè grani", "CF", 1, 20),
  riga("tuka", "Solo Tuka", "KG", 1, 20),
  riga("tuka", "Latte intero", "ml", 1000, 3), riga("meduza", "Latte intero", "L", 1, 2),
  riga("tuka", "Acqua", "LT", 2, 2), riga("meduza", "Acqua", "LT", 5, 5),
  ...coppia("Articolo ambiguo", { piva: "IT10", codice_articolo: "A" }, { piva: "IT10", codice_articolo: "B" }),
  ...coppia("Articolo senza unità", { unita: "N/D" }, { unita: "N/D" }),
  ...coppia("Taglia diversa", { descrizione: "Bicchiere 200 ml" }, { descrizione: "Bicchiere 300 ml" }),
  ...coppia("Fornitori distinti", { piva: "IT20", codice_articolo: "A" }, { piva: "IT21", codice_articolo: "B" }),
];
const risultati = confronta(righe);
assert.equal(risultati.articoli.length, 3);
assert.equal(risultati.uguali, 1);
assert.equal(risultati.ambigui, 1);
const caffe = risultati.articoli.find(r => r.nome === "CAFFÈ GRANI");
assert.deepEqual([caffe.tuka.qty, caffe.tuka.medio, caffe.meduza.medio, caffe.delta, caffe.conviene], [4, 9, 12, 3, "tuka"]);
assert.ok(Math.abs(caffe.percentuale - 100 / 3) < 1e-9);
assert.deepEqual(caffe.tuka.fornitori, ["Torrefazione A", "Torrefazione B"]);

async function provaApi() {
  const originali = [A.config, A.accesso, DB.pool];
  let chiamate = 0, sess = null;
  A.config = () => ({});
  A.accesso = async (_req, _cfg, permesso) => {
    assert.equal(permesso, "contabili");
    return sess ? { sess } : { codice: 401, errore: "non autenticato" };
  };
  DB.pool = () => ({ query: async (sql, params) => {
    chiamate++;
    assert.deepEqual(params, [["tuka", "meduza"], "2026-11-01", "2026-11-30"]);
    for (const filtro of ["fattura_esclusa", "riga_esclusa", "prodotto_cestinato", "NOT f.e_nota_credito", "r.classe IN ('merce', 'nonfood')"]) assert.ok(sql.includes(filtro));
    return { rows: righe };
  } });
  const chiama = async (q = "?dal=2026-11-01&al=2026-11-30", method = "GET") => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.data = v && JSON.parse(v); } };
    await handler({ method, url: "/api/confronto_locali" + q, headers: {} }, res);
    return res;
  };
  try {
    const locali = [{ id: "tuka" }, { id: "meduza" }];
    assert.equal((await chiama()).statusCode, 401);
    for (const s of [{ livello: 2, locali }, { livello: 1, locali: [{ id: "meduza" }] }, { livello: 1, locali, fonte: "chat" }]) {
      sess = s;
      assert.equal((await chiama()).statusCode, 403);
    }
    sess = { livello: 1, locali, fonte: "db" };
    assert.equal((await chiama("?dal=2026-02-30&al=2026-11-30")).statusCode, 400);
    assert.equal((await chiama("?dal=2026-12-01&al=2026-11-30")).statusCode, 400);
    assert.equal((await chiama(undefined, "POST")).statusCode, 405);
    assert.equal(chiamate, 0);
    const res = await chiama("?dal=2026-11-01&al=2026-11-30&tenant=terzo");
    assert.equal(res.statusCode, 200);
    assert.match(res.headers["Cache-Control"], /no-store/);
    assert.deepEqual(res.data.articoli, risultati.articoli);
    const head = await chiama(undefined, "HEAD");
    assert.equal(head.statusCode, 200);
    assert.equal(head.data, undefined);
    assert.equal(chiamate, 1);
  } finally { [A.config, A.accesso, DB.pool] = originali; }
}

async function provaVista() {
  const dom = new JSDOM("<section class='on'></section>", { runScripts: "outside-only" }), w = dom.window;
  try {
    const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    w.MEDUZA = { esc, escA: esc, dIT: s => s, range: () => ({ from: "2026-11-01", to: "2026-11-30" }),
      nfmt: (n, min, max) => n.toLocaleString("it-IT", { minimumFractionDigits: min, maximumFractionDigits: max }) };
    const richieste = [];
    w.fetch = async (url, opt) => { richieste.push([url, opt]); return { ok: true, json: async () => risultati }; };
    w.eval(fs.readFileSync(path.join(__dirname, "../src/views_confronto_locali.js"), "utf8"));
    const vista = w.VIEWS.confronto_locali();
    w.document.querySelector("section").innerHTML = vista.html;
    vista.after();
    await new Promise(r => setImmediate(r));
    const d = w.document;
    assert.equal(richieste[0][0], "/api/confronto_locali?dal=2026-11-01&al=2026-11-30");
    assert.equal(richieste[0][1].cache, "no-store");
    assert.equal(d.querySelectorAll("tbody tr").length, 3);
    const cerca = d.getElementById("cl-cerca");
    cerca.value = "caffe torrefazione";
    cerca.dispatchEvent(new w.Event("input"));
    assert.equal(d.querySelectorAll("tbody tr").length, 1);
    assert.match(d.querySelector("tbody tr").textContent, /CAFFÈ GRANI.*9,00.*12,00.*3,00.*Tuka/);
    cerca.value = ""; cerca.dispatchEvent(new w.Event("input"));
    const locale = d.getElementById("cl-locale");
    locale.value = "meduza"; locale.dispatchEvent(new w.Event("change"));
    assert.equal(d.querySelectorAll("tbody tr").length, 1);
    assert.match(d.querySelector("tbody tr").textContent, /LATTE INTERO.*Meduza/);
  } finally { w.close(); }
}

(async () => {
  await provaApi();
  await provaVista();
  console.log("CONFRONTO LOCALI OK — media ponderata, unità, abbinamenti, permessi e filtri");
})().catch(e => { console.error(e); process.exitCode = 1; });