/* D-342: note solo dopo «No», scheda e stampa senza addetto; DB sintetico. */
"use strict";
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { JSDOM } = require("jsdom");
const A = require("../api/_lib/auth.js"), DB = require("../api/_lib/db.js"), AUD = require("../api/_lib/audit.js");
const handler = require("../api/_rotte/haccp_doc.js");
const scheda = { id: 8, prodotto: "Prodotto prova", fornitore: "Fornitore prova", data_ricevimento: "2026-12-09", trasporto: "refrigerato",
  stato: "da_confermare", automatica: true, addetto: "Nome storico", doc_regolari: true,
  controlli: { temperatura: { v: "si" }, integrita: { v: "no", nota: "Imballo aperto" } } };
let salvata;
A.config = () => ({});
A.accesso = async () => ({ sess: { locale: "prova", utente: "prova", livello: 1 } });
AUD.scrivi = async () => {};
DB.pool = () => ({ async query(sql, p) {
  assert.equal(p[0], "prova");
  if (sql.includes("FROM ricevimento WHERE tenant_id=$1 AND id=$2 FOR UPDATE")) return { rows: [scheda] };
  if (sql.startsWith("UPDATE ricevimento SET prodotto")) {
    assert.doesNotMatch(sql, /\baddetto\b/);
    salvata = { controlli: JSON.parse(p[7]), stato: p[12] };
    return { rows: [] };
  }
  assert.fail(sql);
} });
DB.transazione = (p, fn) => fn(p);
async function prova() {
  const { window: w } = new JSDOM("<main></main>", { runScripts: "outside-only", url: "https://meduza.test/" });
  try {
    const d = w.document, tick = () => new Promise(r => setImmediate(r));
    let stampata, inviata;
    w.fetch = async (_url, opt) => {
      if (opt.method === "POST") inviata = JSON.parse(opt.body);
      return { ok: true, json: async () => ({ ricevimenti: [scheda], id: 8 }) };
    };
    w.open = () => ({ document: { write(v) { stampata = v; }, close() {} }, focus() {} });
    w.eval(fs.readFileSync(path.join(__dirname, "../src/views_haccp_doc.js"), "utf8"));
    w.MEDUZA_HACCP_DOC.render(d.querySelector("main")); await tick();
    d.querySelector("[data-hd-apri]").click();
    assert.equal(d.querySelector("[data-k='addetto']"), null);
    const nota = k => d.querySelector(`[data-nota='${k}']`);
    const scegli = (k, v) => d.querySelector(`[data-sn='${k}'] [data-v='${v}']`).click();
    assert.ok(nota("temperatura").disabled && nota("condizioni").disabled);
    assert.equal(nota("integrita").disabled, false);
    scegli("temperatura", "no"); assert.equal(nota("temperatura").disabled, false);
    nota("temperatura").value = "Nota temporanea";
    scegli("temperatura", "si"); assert.ok(nota("temperatura").disabled);
    d.querySelector("[data-hd-stampa]").click(); assert.doesNotMatch(stampata, /addetto al ricevimento|Nome storico/i);
    d.querySelector("[data-hd-salva]").click(); await tick();
    assert.ok(!Object.hasOwn(inviata, "addetto"));
    assert.equal(inviata.controlli.temperatura.nota, null);
    assert.equal(inviata.controlli.integrita.nota, "Imballo aperto");
    const res = { setHeader() {}, end(s) { this.j = JSON.parse(s); } };
    await handler({ method: "POST", url: "/api/haccp_doc", headers: { "content-type": "application/json" }, body: { ...inviata, conferma: true,
      addetto: "Da ignorare", controlli: { ...inviata.controlli, temperatura: { v: "si", nota: "Non ammessa" }, condizioni: { v: "si" }, organolettici: { v: "si" }, scadenza: { v: "si" } } } }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.j));
    assert.equal(salvata.stato, "compilata");
    assert.equal(salvata.controlli.temperatura.nota, null);
    assert.equal(salvata.controlli.integrita.nota, "Imballo aperto");
    console.log("RICEVIMENTO OK — note vincolate all’esito e nessun addetto richiesto in scheda o stampa");
  } finally { w.close(); }
}
prova().catch(e => { console.error(e); process.exitCode = 1; });