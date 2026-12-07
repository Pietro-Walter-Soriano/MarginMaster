/* python scripts/seed.py && node scripts/check_omaggi_articolo.js — browser e API, nessun DB reale. */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");
const A = require("../api/_lib/auth.js"), DB = require("../api/_lib/db.js"), P = require("../api/_lib/permessi.js");
const omaggi = require("../api/_rotte/omaggi_articolo.js"), pb = require("../api/_rotte/prezzi_base.js");
const prodotto = "Polpo prova omaggi", fornitore = "Pescheria di prova", descrizione = "Polpo atlantico di prova";
let tenant = "meduza", livello = 1, id = 0, letture = 0, dataFattura;
const dati = [], audit = [];
const db = { async query(sql, p) {
  if (sql.startsWith("SELECT id, descrizione, fornitore") && sql.includes("FROM omaggio_articolo")) {
    letture++;
    return { rows: dati.filter(o => o.tenant === p[0]).map(({ tenant, ...o }) => o) };
  }
  if (sql.startsWith("SELECT")) return { rows: [] };
  if (sql.startsWith("INSERT INTO audit")) { audit.push(p); return { rows: [] }; }
  if (sql.startsWith("INSERT INTO omaggio_articolo")) {
    const [tenant, descrizione, fornitore, data, unita, quantita] = p;
    dati.push({ tenant, id: ++id, descrizione, fornitore, data, unita, quantita: String(quantita) });
    return { rows: [{ id }] };
  }
  if (sql.startsWith("DELETE FROM omaggio_articolo")) {
    const i = dati.findIndex(o => o.tenant === p[0] && o.id === p[1]);
    return { rows: i < 0 ? [] : dati.splice(i, 1) };
  }
  assert.fail(sql);
} };
A.config = () => ({});
A.accesso = async (_req, _cfg, permesso) => {
  const sess = { locale: tenant, utente: "prova", livello, permessi: P.effettivi(livello, { foodcost: true }) };
  return permesso && !P.puo(sess, permesso) ? { codice: 403, errore: "Non autorizzato" } : { sess };
};
DB.pool = () => db;
DB.transazione = (pool, fn) => fn(pool);
async function api(rotta, body) {
  const req = { method: body ? "POST" : "GET", url: "/api/" + rotta, body, headers: { "content-type": "application/json" } };
  const res = { setHeader() {}, end(s) { this.j = JSON.parse(s); } };
  await (rotta === "omaggi_articolo" ? omaggi : pb)(req, res);
  return { status: res.statusCode, ok: res.statusCode === 200, json: async () => res.j, j: res.j };
}
const html = fs.readFileSync(path.join(__dirname, "../dist/meduza-cruscotto.html"), "utf8")
  .replace(/var DATA = (\{.*\});\s*$/m, (_, json) => {
    const dati = JSON.parse(json);
    dataFattura = dati.meta.periodo.a;
    dati.acquisti.push({ idSdi: "POLPO-TEST", data: dataFattura, fornitore, totale: 200,
      righe: [{ descrizione, prodotto, categoria: "Pesce", qty: 20, unita: "KG", totale: 200 }] });
    return "var DATA = " + JSON.stringify(dati) + ";\n";
  });
const errori = [], vc = new VirtualConsole();
vc.on("jsdomError", e => errori.push(e.message));
const { window: w } = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.OMAGGI_ARTICOLO_DB = [];
    w.confirm = () => true;
    w.scrollTo = w.scrollBy = w.Element.prototype.scrollIntoView = noop;
    w.HTMLCanvasElement.prototype.getContext = function () {
      return new Proxy({ canvas: this, measureText: () => ({ width: 10 }), createLinearGradient: () => ({ addColorStop: noop }), createRadialGradient: () => ({ addColorStop: noop }) },
        { get: (t, k) => k in t ? t[k] : noop });
    };
    w.fetch = (url, opt) => url === "/api/omaggi_articolo" || url === "/api/prezzi_base" ? api(url.split("/").at(-1), opt?.body && JSON.parse(opt.body))
      : Promise.resolve({ status: 404, ok: false, json: async () => ({}), text: async () => "" });
  } });
const d = w.document, q = s => d.querySelector(s);
async function attendi(fn, msg) {
  for (let i = 0; i < 70; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 20)); }
  assert.fail(msg);
}
(async () => {
  if (d.readyState !== "complete") await new Promise(r => w.addEventListener("load", r, { once: true }));
  const base = { azione: "crea", descrizione, fornitore, data: dataFattura, unita: "KG", quantita: 10 };
  assert.equal((await api("omaggi_articolo", { ...base, quantita: 0 })).status, 400);
  assert.equal((await api("omaggi_articolo", { ...base, quantita: 0.00001 })).status, 400);
  assert.equal((await api("omaggi_articolo", { ...base, data: "2026-02-30" })).status, 400);
  livello = 2;
  assert.equal((await api("omaggi_articolo", base)).status, 403);
  livello = 1;
  assert.equal(w.MEDUZA_APRI_ARTICOLO({ prodotto, fornitore, unita: "KG" }), true);
  assert.match(q("[data-sa-medio]").textContent, /10,00/);
  q("[data-mc='omaggi']").open = true;
  q("[data-omaggio-apri]").click();
  const form = q("[data-omaggio-form]");
  assert.equal(form.elements.namedItem("unita").value, "KG");
  form.elements.namedItem("data").value = dataFattura;
  form.elements.namedItem("quantita").value = "10,0";
  form.querySelector("[type='submit']").click();
  await attendi(() => q("[data-omaggi-quantita]"), "il salvataggio aggiorna la scheda");
  assert.match(q("[data-omaggi-quantita]").textContent, /30 KG/);
  assert.match(q("[data-sa-medio]").textContent, /6,67.*omaggi inclusi/);
  assert.match(q("[data-sa-pt='ult']").textContent, /10,00/);
  assert.match(q(".sa-fatti").textContent, /200,00/);
  assert.equal(audit.length, 1);
  assert.equal((await api("prezzi_base")).j.omaggi_articolo[0].quantita, 10);
  tenant = "tuka";
  assert.equal((await api("omaggi_articolo", { azione: "togli", id })).status, 404);
  assert.deepEqual((await api("prezzi_base")).j.omaggi_articolo, []);
  tenant = "meduza"; livello = 3;
  const prima = letture;
  assert.equal((await api("prezzi_base")).j.omaggi_articolo, undefined);
  assert.equal(letture, prima);
  livello = 1;
  const pezzi = (await api("omaggi_articolo", { ...base, unita: "PZ", quantita: 5 })).j.omaggio;
  const vecchio = (await api("omaggi_articolo", { ...base, data: "2020-01-01" })).j.omaggio;
  w.OMAGGI_ARTICOLO_DB = [...w.OMAGGI_ARTICOLO_DB, pezzi, vecchio];
  w.MEDUZA_RENDER_TIENI();
  assert.match(q("[data-omaggi-quantita]").textContent, /30 KG.*5 PZ/);
  assert.match(q("[data-sa-medio]").textContent, /6,67/);
  assert.match(q("[data-mc='omaggi']").textContent, /fuori periodo/);
  q("[data-omaggio-togli='1']").click();
  await attendi(() => !q("[data-omaggio-togli='1']"), "l'omaggio viene rimosso");
  assert.match(q("[data-omaggi-quantita]").textContent, /20 KG.*5 PZ/);
  assert.match(q("[data-sa-medio]").textContent, /10,00/);
  const oggi = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  const nuovo = (await api("omaggi_articolo", { ...base, data: oggi, quantita: 2 })).j.omaggio;
  w.OMAGGI_ARTICOLO_DB = [...w.OMAGGI_ARTICOLO_DB, nuovo];
  w.MEDUZA_RENDER_TIENI();
  assert.equal(w.MEDUZA.range(0).to, oggi, "Articoli include anche l'omaggio dopo l'ultima fattura");
  if (oggi > dataFattura) {
    assert.equal(w.MEDUZA.setCustom({ from: oggi, to: oggi }), null);
    w.MEDUZA_RENDER_TIENI();
    assert.match(q("[data-omaggi-quantita]").textContent, /2 KG/);
    assert.match(q("[data-sa-medio]").textContent, /0,00.*omaggi inclusi/);
    assert.doesNotMatch(q("[data-omaggi-quantita]").textContent, /20 KG|5 PZ/, "senza fatture nel periodo non si riusano le vecchie quantità");
  }
  assert.deepEqual(errori, []);
  console.log("OMAGGI ARTICOLO OK — quantità, media a costo zero, periodo, unità, audit e permessi");
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => w.close());