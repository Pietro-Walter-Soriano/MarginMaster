/* python scripts/seed.py && node scripts/check_foodcost_servizio_persone.js */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");
const SV = require("../src/ordini_servizio.js");
const servizio = require("../api/_rotte/ordini_servizio.js");
const A = require("../api/_lib/auth.js"), DB = require("../api/_lib/db.js"), AUD = require("../api/_lib/audit.js");

const distinta = { id: 7, nome: "Ricetta di prova", sezione: "Menù prova", versione: 1, resa: 10, resa_um: "PORZ", prezzo: 11, iva: 10,
  righe: [{ t: "acq", nome: "Ingrediente prova", desc: "Ingrediente prova", forn: "Fornitore prova", q: 1000, u: "g", um: "KG", p: 10, scarto: 10 }] };
const o = { id: 8, titolo: "Festa prova", cliente: "Cliente prova", data: "2026-11-28", stato: "confermata", ospiti: 25, ospiti_contratto: 30, prezzo_persona: 123.45,
  menu: [{ sez: "Primi", distinta: 7, nome: distinta.nome, q: 1, um: "PORZ" }] };
const errori = [];
let generata, lista = [], inviate = [];
/* Si esegue il vero handler, sostituendo solo sessione e database. I valori salvati nella
   lista Ordini vengono poi letti dalle viste: il mock non inventa la quota a persona. */
async function passaAgliOrdini(corpo, spesaOspiti) {
  const [config, accesso, pool, transazione, scrivi] = [A.config, A.accesso, DB.pool, DB.transazione, AUD.scrivi];
  const cli = { async query(sql, p) {
    let rows = [];
    if (sql.includes("FROM ordine_servizio")) rows = [{ ...o, spesa_ospiti: spesaOspiti }];
    else if (sql.startsWith("SELECT id, descrizione, fornitore, unita, quantita, costo,")) rows = lista;
    else if (sql.includes("FROM reparto WHERE")) rows = [{ id: 3, nome: "Feste private", attivo: true, colore: 0 }];
    else if (sql.includes("count(*)::int AS n FROM lista_riga")) rows = [{ n: inviate.length }];
    else if (sql.startsWith("SELECT id, quantita, unita, nota FROM lista_riga")) rows = [];
    else if (sql.startsWith("INSERT INTO lista_riga")) {
      const [, reparto, descrizione, fornitore, unita, quantita, nota] = p;
      inviate.push({ id: inviate.length + 1, reparto, descrizione, fornitore, unita, quantita, nota });
    } else if (sql.startsWith("UPDATE servizio_spesa SET in_ordini_il")) {
      lista.forEach(r => { if (p[1].includes(r.id)) r.in_ordini_il = o.data; });
    } else if (sql.includes("FROM servizio_spesa WHERE tenant_id")) rows = lista;
    else assert.fail("Query inattesa: " + sql);
    return { rows };
  } };
  try {
    A.config = () => ({});
    A.accesso = async () => ({ sess: { locale: "meduza", utente: "test", livello: 1, permessi: { servizio: true, servizio_spesa: true, accessi: true } } });
    DB.pool = () => cli;
    DB.transazione = async (p, fn) => fn(p);
    AUD.scrivi = async () => {};
    const res = { setHeader() {}, end(data) { this.data = JSON.parse(data); } };
    await servizio({ method: "POST", url: "/api/ordini_servizio", headers: { "content-type": "application/json" }, body: corpo }, res);
    return { status: res.statusCode, j: res.data };
  } finally {
    [A.config, A.accesso, DB.pool, DB.transazione, AUD.scrivi] = [config, accesso, pool, transazione, scrivi];
  }
}
const vc = new VirtualConsole(); vc.on("jsdomError", e => errori.push(e.message));
const html = fs.readFileSync(path.join(__dirname, "../dist/meduza-cruscotto.html"), "utf8");
const dom = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.scrollTo = w.scrollBy = w.Element.prototype.scrollIntoView = noop;
    w.requestAnimationFrame = cb => w.setTimeout(() => cb(w.performance.now()), 16);
    w.cancelAnimationFrame = id => w.clearTimeout(id);
    w.HTMLCanvasElement.prototype.getContext = function () {
      return new Proxy({ canvas: this, measureText: () => ({ width: 10 }), createLinearGradient: () => ({ addColorStop: noop }), createRadialGradient: () => ({ addColorStop: noop }) },
        { get: (t, k) => k in t ? t[k] : noop });
    };
    w.fetch = async (url, opt) => {
      const rotta = String(url).split("?")[0], corpo = opt?.body && JSON.parse(opt.body);
      let j = {}, status = 200;
      if (rotta === "/api/foodcost") j = { pronto: true, distinte: [distinta] };
      else if (rotta === "/api/ordini_servizio") {
        if (corpo?.azione === "spesa-genera") {
          generata = corpo;
          lista = SV.validaSpesa(corpo.righe).righe.map((r, i) => ({ ...r, id: i + 1 }));
        }
        j = { puo: { spesa: true, modifica: true, economia: true }, ordini: [{ ...o, spesa_ospiti: generata ? o.ospiti : null }],
          spesa: { id: o.id, righe: lista }, esito: { nuove: lista.length, inviate: lista.length } };
        if (corpo?.azione === "spesa-ordini") ({ status, j } = await passaAgliOrdini(corpo, generata.ospiti));
      } else if (rotta === "/api/ordini") {
        j = { oggi: o.data, lista: inviate, ordini: inviate.length ? [{ id: 12, stato: "aperto", creato: o.data, inviato_il: o.data + "T11:00:00Z",
          fornitore: distinta.righe[0].forn, righe: inviate, consegne: [] }] : [] };
      } else if (rotta !== "/api/reparti") status = 404;
      return { status, ok: status === 200, json: async () => j, text: async () => "" };
    };
  } });
const w = dom.window, d = w.document;
const el = id => d.getElementById(id);
const pausa = ms => new Promise(r => setTimeout(r, ms));
async function attendi(fn, messaggio) {
  for (let i = 0; i < 70; i++) { const v = fn(); if (v) return v; await pausa(20); }
  assert.fail(messaggio);
}
const clic = async (s, messaggio = s) => (await attendi(() => d.querySelector(s), messaggio)).click();

(async () => {
  if (d.readyState !== "complete") await new Promise(r => w.addEventListener("load", r, { once: true }));
  w.MEDUZA_NAV("foodcost");
  await clic("#fc-root [data-fc='gruppo-apri']"); await clic("#fc-root tr[data-id='7']");
  assert.equal(el("fc-resa-um").selectedOptions[0].textContent, "persone");
  assert.equal(el("fc-th-q").textContent, "Netto per persona");
  assert.equal(el("fc-q-unit-0").textContent, "100 g");
  assert.match(el("fc-k-costo").textContent, /1,10/);
  assert.match(el("fc-k-netto").textContent, /10,00/);
  el("fc-righe").querySelector(".fc-riga[data-r='0']").click();
  assert.ok(el("fc-righe").querySelector(".fc-riga-attiva"));
  const resa = el("fc-resa"); resa.value = "20"; resa.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.equal(el("fc-q-unit-0").textContent, "50 g", "il netto si divide in diretta senza cambiare la ricetta");
  resa.value = "10"; resa.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.equal(d.querySelector("[data-fc-in='q']").value, "1000");
  await clic("[data-fc='indietro']");
  assert.ok(d.querySelector("tr.fc-distinta-attiva[data-id='7']"));

  w.MEDUZA_NAV("servizio"); await clic("#sv-root button[data-sv='apri']");
  await clic("#sv-root [data-sv='genera']");
  const g = await attendi(() => generata, "generazione lista");
  assert.equal(g.ospiti, 25, "si usano i presenti, non le persone da contratto");
  assert.equal(g.righe[0].unita, "kg");
  assert.equal(g.righe[0].quantita, 2.75, "1 kg netto per 10 × 1,10 scarto × 25/10 = 2,75 kg");
  assert.equal(g.righe[0].costo, 27.5);
  await clic("#sv-root [data-sv='stampa']");
  const fd = el("sv-foglio-fr").contentDocument;
  const mare = fd.getElementById("fg-mare"), terra = fd.getElementById("fg-terra");
  const scrivi = (campo, valore) => { campo.value = valore; campo.dispatchEvent(new fd.defaultView.Event("input")); };
  scrivi(mare, "15"); assert.equal(terra.value, "10");
  assert.equal(fd.getElementById("fg-terra-carta").textContent, "10");
  scrivi(terra, "26"); assert.equal(fd.getElementById("fg-stampa").disabled, true);
  scrivi(terra, "0"); assert.equal(mare.value, "25");
  assert.equal(fd.getElementById("fg-stampa").disabled, false);
  assert.doesNotMatch(fd.body.textContent, /123[,.]45|€/);
  w.dispatchEvent(new w.MessageEvent("message", { data: "chiudi-foglio" }));

  const obsoleta = await passaAgliOrdini({ azione: "spesa-ordini", id: o.id, tutte: true }, 24);
  assert.equal(obsoleta.status, 409, "non invia una lista calcolata per un numero diverso di presenti");
  assert.equal(inviate.length, 0);
  await clic("#sv-root [data-sv='ordini-tutto']");
  await attendi(() => inviate.length && el("sv-msg")?.textContent.includes("mandato"), "passaggio agli Ordini");
  assert.equal(inviate[0].quantita, 2.75);
  assert.match(inviate[0].nota, /lista per 25 persone.*0,11 kg\/persona/);
  Object.assign(w.MEDUZA_REPARTI, { centri: () => [{ id: 3, nome: "Feste private", colore: 0, attivo: true }], carica: async () => {}, schemaOk: () => true });
  w.MEDUZA_NAV("ordini");
  await clic("[data-or-a='vista'][data-v='da-fare']");
  assert.match(el("or-body").textContent, /lista per 25 persone/i);
  await clic("[data-or-a='vista'][data-v='consegna']");
  assert.match(el("or-body").querySelector(".or-nota-riga").textContent, /0,11 kg\/persona/);
  assert.match(el("or-body").textContent, /2,75 kg/);
  assert.deepEqual(errori, []);
  console.log("FOOD COST/SERVIZIO OK — evidenza, netto a persona, fabbisogno, Ordini/Consegne, ripartizione di stampa");
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(async () => { await pausa(100); w.close(); });