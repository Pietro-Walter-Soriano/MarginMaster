/* D-340: permessi di consultazione, modifica e allestimento nelle API e nella vista. */
"use strict";
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { JSDOM } = require("jsdom");
const P = require("../api/_lib/permessi.js"), A = require("../api/_lib/auth.js"), DB = require("../api/_lib/db.js"), AUD = require("../api/_lib/audit.js");
const servizio = require("../api/_rotte/ordini_servizio.js");
const base = { id: 8, titolo: "Festa prova", cliente: "Cliente prova", cliente_telefono: "080 123456", data: "2026-12-11", stato: "confermata", ospiti: 65, ospiti_contratto: 65,
  menu: [{ nome: "Menù prova", distinta: 7, um: "PORZ", q: 1 }], nota: "Nota cucina prova", sala: { tavoli: 45, allestimento: { fiori: "Centrotavola riservato" }, servizi: { dj: { attivo: true, nota: "Musica riservata" } }, campi: [
    { titolo: "Allestire ingresso", tipo: "nota", nota: "Ingresso riservato" }, { titolo: "Servizio personale", tipo: "flag", attivo: true, nota: "Dettaglio servizio personale" }] } };
const ricetteFesta = [
  { id: 7, nome: "Menù prova", resa: 1, resa_um: "PORZ", righe: [{ t: "dis", id: 9, nome: "Portata prova", q: 1, u: "porz" }] },
  { id: 9, nome: "Portata prova", resa: 1, resa_um: "PORZ", righe: [{ t: "man", nome: "Ingrediente della portata", q: 20, u: "g", um: "KG" }] },
];
const testoRiservato = /Centrotavola riservato|Musica riservata|Ingresso riservato/;
const m = { servizio_modifica: true }, a = { servizio_allestimento: true };
let festa = structuredClone(base), sess, scritture = 0;
A.config = () => ({});
A.accesso = async () => ({ sess });
AUD.scrivi = async () => {};
DB.transazione = (p, fn) => fn(p);
DB.pool = () => ({ async query(sql, p) {
  assert.equal(p[0], "test");
  if (sql.startsWith("WITH RECURSIVE ricette")) { assert.deepEqual(p[1], [7]); return { rows: ricetteFesta }; }
  if (sql.includes("FROM servizio_spesa WHERE")) return { rows: [] };
  if (sql.includes("FROM ordine_servizio")) return { rows: [festa] };
  if (sql.startsWith("UPDATE ordine_servizio SET data")) {
    scritture++;
    festa = { ...festa, titolo: p[3], sala: JSON.parse(p[16]) };
    return { rows: [] };
  }
  assert.fail(sql);
} });
const usa = (livello, personali) => { sess = { livello, locale: "test", utente: "prova", permessi: P.effettivi(livello, { ...m, ...a }, personali) }; };
async function api(body, ricette = false, stampa = false) {
  const res = { setHeader() {}, end(s) { this.j = JSON.parse(s); } };
  await servizio({ method: body ? "POST" : "GET", url: "/api/ordini_servizio?id=8" + (ricette ? "&ricette=1" : "") + (stampa ? "&stampa=1" : ""), body, headers: { "content-type": "application/json" } }, res);
  return res;
}
async function vista({ modifica, allestimento }) {
  const { window: w } = new JSDOM("<section></section>", { runScripts: "outside-only", url: "https://meduza.test" });
  try {
    const d = w.document, el = s => d.querySelector(s), tick = () => new Promise(r => setImmediate(r));
    const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    w.MEDUZA = { D: {}, esc, escA: esc, num: String, nfmt: String, eur: String, dIT: String, oggi: () => base.data, puo: k => !!sess.permessi[k] };
    w.MEDUZA_TAB = () => "servizio"; w.scrollTo = () => {};
    w.fetch = async url => { assert.match(url, /^\/api\/ordini_servizio/); const res = await api(null, url.includes("ricette=1"), url.includes("stampa=1")); return { ok: res.statusCode === 200, json: async () => res.j }; };
    for (const f of ["ordini_servizio", ...(sess.livello === 3 ? ["views_foodcost"] : []), "views_servizio"]) w.eval(fs.readFileSync(path.join(__dirname, `../src/${f}.js`), "utf8"));
    const v = w.VIEWS.servizio(); el("section").innerHTML = v.html; v.after(); await tick();
    assert.equal(!!el("[data-sv='nuovo']"), modifica);
    el("[data-sv='apri']").click();
    if (sess.livello === 3) {
      await tick();
      assert.equal(w.MEDUZA_FOODCOST.puo(), false);
      const li = el(".sv-portate-collegate > li"), ing = li.querySelector("details.sv-ing");
      assert.match(li.querySelector("strong").textContent, /Portata prova/);
      assert.equal(ing.open, false);
      ing.querySelector("summary").click();
      assert.ok(ing.open);
      assert.match(ing.textContent, /Ingrediente della portata/);
    }
    assert.match(el("#sv-root").textContent, /Cliente prova.*65/s);
    assert.equal(testoRiservato.test(el("#sv-root").textContent), allestimento);
    for (const k of ["modifica", "stato"]) assert.equal(!!el(`[data-sv='${k}']`), modifica);
    el("[data-sv='stampa']").click(); el("[data-sv='stampa-cucina']").click(); await tick();
    const frame = el("#sv-foglio-fr");
    assert.equal(testoRiservato.test(frame.contentDocument.body.textContent), allestimento);
    assert.doesNotMatch(frame.contentDocument.body.textContent, /Musica riservata|Prestazione musicale DJ|Servizio personale/i);
    assert.match(frame.contentDocument.body.textContent, /Nota cucina prova/);
    assert.deepEqual([...frame.contentDocument.querySelectorAll(".fg-portate li li")].map(li => li.textContent), ["Portata prova"]);
    assert.doesNotMatch(frame.contentDocument.body.textContent, /Ingrediente della portata|20 g|Cliente prova/);
    w.dispatchEvent(new w.MessageEvent("message", { data: "chiudi-foglio", source: frame.contentWindow }));
    if (modifica) {
      el("[data-sv='modifica']").click();
      assert.ok(el("#sv-oc") && el("#sv-tavoli"));
      assert.equal(!!el("#sv-all-fiori"), allestimento);
    }
  } finally { w.close(); }
}

(async () => {
  const edit = { ...base, azione: "ordine", titolo: "Festa aggiornata", sala: { ...base.sala, allestimento: { fiori: "Nuovi fiori" }, servizi: {}, campi: [] } };
  for (const livello of [2, 3]) {
    usa(livello);
    const leggi = (await api()).j;
    assert.equal(leggi.puo.modifica, false);
    assert.equal(leggi.puo.allestimento, false);
    assert.equal(leggi.ordini[0].sala.tavoli, 45);
    assert.equal(leggi.ordini[0].cliente_telefono, livello === 2 ? base.cliente_telefono : undefined);
    for (const k of ["allestimento", "servizi", "campi"]) assert.equal(Object.hasOwn(leggi.ordini[0].sala, k), false);
    assert.equal((await api(null, true)).j.dati_allestimento, undefined);
    const pdf = (await api(null, true, true)).j;
    assert.equal(pdf.dati_allestimento, undefined);
    assert.equal(pdf.ricette, undefined);
    assert.deepEqual(pdf.menu, [{ nome: "Menù prova", gruppo: "", portate: ["Portata prova"] }]);
    assert.doesNotMatch(JSON.stringify(pdf), /Ingrediente della portata|"q"|"pax"/);
    for (const body of [edit, { azione: "ordine-stato", id: 8, stato: "svolta" }, { azione: "ordine-elimina", id: 8 }]) assert.equal((await api(body)).statusCode, 403);
  }
  assert.equal(scritture, 0);
  usa(2); await vista({ modifica: false, allestimento: false });
  usa(3); await vista({ modifica: false, allestimento: false });
  usa(2, a); await vista({ modifica: false, allestimento: true });
  assert.equal((await api(edit)).statusCode, 403);
  usa(2, m); await vista({ modifica: true, allestimento: false });
  assert.equal((await api(edit)).statusCode, 200);
  assert.equal(festa.titolo, "Festa aggiornata");
  for (const k of ["allestimento", "servizi", "campi"]) assert.deepEqual(festa.sala[k], base.sala[k]);
  usa(2, { ...m, ...a }); await vista({ modifica: true, allestimento: true });
  assert.equal((await api(edit)).statusCode, 200);
  assert.equal(festa.sala.allestimento.fiori, "Nuovi fiori");
  assert.equal((await api(null, true)).j.dati_allestimento.allestimento.fiori, "Nuovi fiori");
  usa(1);
  assert.equal((await api()).j.puo.allestimento, true);
  console.log("ACCESSI FESTE OK — livelli, eccezioni personali, API, modifica e stampa");
})().catch(e => { console.error(e); process.exitCode = 1; });