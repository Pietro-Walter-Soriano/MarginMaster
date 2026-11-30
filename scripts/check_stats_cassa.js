/* Bundle sintetico: python scripts/seed.py && node scripts/check_stats_cassa.js */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");
const { calcolaStats, costruisciGiorno } = require("../api/_rotte/vendite.js");

const g = "2026-11-26", giornoDopo = "2026-11-27";
const nomi = { fascia: { 1: "Pranzo", 2: "Cena" }, servizio: { 1: "Sala" } };
const doc = (id, tot, extra = {}) => ({ id, num: 9000 + id, lotto: g, g, d: g + "T22:30:00", doc: "Scontrino", tot,
  cop: 0, parti: 1, fascia: 2, servizio: 1, nr: 1, sc: 0, pz: "Pizza", tav: { tavolo: "A1" }, ...extra });
const documenti = [doc(1, 60, { cop: 3, fascia: 1 }), doc(2, 20, { num: 42, parti: 2, parte: 1, cop: 3 }),
  doc(3, 20, { num: 42, parti: 2, parte: 2, cop: 7, lotto: giornoDopo, d: giornoDopo + "T00:10:00" }),
  doc(4, 10, { fascia: null }), doc(5, 4, { cop: 1, pz: "Acqua naturale" }),
  ...Array.from({ length: 29 }, (_, i) => doc(i + 6, 10))];
const righe = documenti.map(s => ({ tid: s.id, n: s.pz, q: 1, p: s.tot, s: 0, v: false }));
const stats = calcolaStats(documenti, righe);
assert.equal(stats.kpi.coperti, 4, "non sommare i coperti dei conti divisi o mancanti");
assert.equal(stats.incasso, 404);
assert.equal(stats.conti, 33);
assert.equal(stats.kpi.medio, 12.24);
assert.equal(stats.settimana.giorni[4].inc, 404, "dopo mezzanotte vale ancora la giornata di cassa");
const senza = calcolaStats(documenti, righe, { senzaAcqua: true });
assert.equal(senza.kpi.coperti, 3);
assert.equal(senza.incasso, 400);
assert.equal(senza.scontriniTotali, 34);
assert.equal(calcolaStats([doc(7, 5)], []).kpi.coperti, null);
const senzaNumero = costruisciGiorno({ tr: [{ id: 15, guests_num: 2, total_amount: 12, bookkeeping_date: g },
  { id: 16, guests_num: 4, total_amount: 18, bookkeeping_date: g }], ta: [], tt: [], art: {} });
assert.equal(calcolaStats(senzaNumero, []).kpi.coperti, 6, "due numeri mancanti non fanno un conto diviso");

const vc = new VirtualConsole(), errori = []; vc.on("jsdomError", e => errori.push(e.message));
const richiesteDet = [];
const giornoSingolo = "2026-11-25", senzaDocumenti = "2026-11-24";
const unico = doc(80, 100, { cop: 5, g: giornoSingolo, lotto: giornoSingolo, d: giornoSingolo + "T12:30:00", pz: "Pasta" });
const statsUnico = calcolaStats([unico], []), statsVuote = calcolaStats([], []);
const dom = new JSDOM(fs.readFileSync(path.join(__dirname, "../dist/meduza-cruscotto.html"), "utf8"), {
  url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.scrollTo = w.Element.prototype.scrollIntoView = noop;
    w.requestAnimationFrame = cb => w.setTimeout(() => cb(w.performance.now()), 16);
    w.cancelAnimationFrame = id => w.clearTimeout(id);
    w.HTMLCanvasElement.prototype.getContext = function () {
      return new Proxy({ canvas: this, measureText: () => ({ width: 10 }), createLinearGradient: () => ({ addColorStop: noop }) },
        { get: (o, k) => k in o ? o[k] : noop });
    };
    w.fetch = async url => {
      const u = new URL(url, w.location.href);
      const p = u.searchParams;
      const ok = j => ({ status: 200, ok: true, json: async () => j });
      if (u.pathname !== "/api/vendite") return { status: 404, ok: false, json: async () => ({}) };
      if (p.has("limiti")) return ok({ primo: g, ultimo: g });
      if (p.has("id")) {
        richiesteDet.push([p.get("id"), p.get("lotto")]);
        const s = documenti.find(s => String(s.id) === p.get("id") && s.lotto === p.get("lotto"));
        assert.ok(s, "il documento è letto con id e lotto corretti");
        return ok({ scontrino: { ...s, righe: [{ h: 1, n: s.pz, q: 1, p: s.tot, s: 0, iva: 10 }] } });
      }
      const a = p.get("a");
      if (p.has("stats")) return ok({ nomi, troncato: a === giornoSingolo,
        stats: a === giornoSingolo ? statsUnico : a === senzaDocumenti ? statsVuote : p.has("senza") ? senza : stats });
      return ok({ nomi, troncato: a === giornoSingolo, scontrini: a === giornoSingolo ? [unico] : a === senzaDocumenti ? [] : documenti,
        locale: "Locale demo", primo: senzaDocumenti, ultimo: g });
    };
  },
});
const w = dom.window, d = w.document;
const el = id => d.getElementById(id);
async function attendi(fn) {
  for (let i = 0; i < 80; i++) { const v = fn(); if (v) return v; await new Promise(r => setTimeout(r, 15)); }
  assert.fail("Stato non raggiunto");
}
const clic = async sel => (await attendi(() => d.querySelector(sel))).click();

(async () => {
  if (d.readyState !== "complete") await new Promise(r => w.addEventListener("load", r, { once: true }));
  w.MEDUZA_NAV("scontrini");
  await attendi(() => el("sc-lista")?.querySelector("[data-sc-sel]"));
  await clic("[data-st='apri']");
  await attendi(() => d.querySelector(".st-riepilogo"));
  assert.deepEqual([...d.querySelectorAll(".st-riepilogo th")].map(e => e.textContent), ["Coperti", "Fatturato", "Scontrino medio"]);
  assert.deepEqual([...d.querySelectorAll(".st-riepilogo strong")].map(e => e.textContent.replace(/\s/g, "")), ["4", "404,00€", "12,24€"]);
  assert.ok(d.querySelector(".st-torta"));
  assert.match(d.querySelector(".st-legenda").textContent, /Non indicata/);
  assert.equal(d.querySelectorAll("#st-vista > .st-grafici .st-barre li").length, 7);
  assert.equal(el("st-doc").open, false);
  assert.equal(d.querySelectorAll("[data-st-doc]").length, 0);
  assert.equal(d.activeElement.dataset.st, "chiudi");
  assert.ok(el("sc-root").closest(".app").hasAttribute("inert"));
  assert.equal(el("mdz-barra").closest("[inert]"), null, "il periodo resta utilizzabile");

  const primaDet = richiesteDet.length;
  await clic("#st-doc > summary");
  await attendi(() => d.querySelectorAll("[data-st-doc]").length === 30);
  assert.equal(richiesteDet.length, primaDet, "aprire il registro non carica i dettagli");
  assert.match(el("st-doc-esito").textContent, /di 34 documenti/);
  await clic("[data-st='doc-avanti']");
  assert.equal(d.querySelectorAll("[data-st-doc]").length, 4);
  assert.equal(d.activeElement, el("st-doc-indice"));
  const q = el("st-doc-q");
  q.value = "Acqua naturale";
  q.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.equal(d.querySelectorAll("[data-st-doc]").length, 1);
  await clic("[data-st-doc='0']");
  await attendi(() => d.querySelector(".st-doc-corpo .sc-carta"));
  assert.equal(richiesteDet.length, primaDet + 1);
  assert.deepEqual(richiesteDet.at(-1), ["5", g]);
  assert.match(d.querySelector(".st-doc-corpo").textContent, /Acqua naturale/);
  const originale = el("st-doc-riga-0");
  await clic("#st-acq");
  await attendi(() => d.querySelector(".st-riepilogo").textContent.includes("400,00"));
  assert.equal(el("st-doc-riga-0"), originale, "il filtro acqua non altera né rimonta il registro");
  assert.equal(originale.getAttribute("aria-expanded"), "true");
  originale.click(); originale.click();
  assert.equal(richiesteDet.length, primaDet + 1, "il documento già aperto è in cache");

  await clic("[data-st-sez='portate']");
  assert.equal(el("st-doc").hidden, true);
  assert.ok(el("st-q"), "rimangono le analisi esistenti");
  assert.equal(w.MEDUZA.setCustom({ from: giornoSingolo, to: giornoSingolo }), null);
  w.MEDUZA_RENDER();
  await attendi(() => el("st-sub").textContent.includes("1 conto · 1 documento"));
  await clic("[data-st-sez='panoramica']");
  assert.match(el("st-vista").textContent, /100,00/);
  assert.match(el("st-avvisi").textContent, /Statistiche parziali/);
  q.value = "";
  q.dispatchEvent(new w.Event("input", { bubbles: true }));
  await attendi(() => el("st-doc-riga-0")?.textContent.includes("9080"));
  assert.equal(d.querySelectorAll("[data-st-doc]").length, 1);
  assert.match(el("st-doc-lista").textContent, /Restringi il periodo/);
  assert.equal(w.MEDUZA.setCustom({ from: senzaDocumenti, to: senzaDocumenti }), null);
  w.MEDUZA_RENDER();
  await attendi(() => el("st-vista").textContent.includes("Nessuno scontrino nel periodo"));
  assert.equal(d.querySelector(".st-riepilogo"), null);
  assert.equal(el("st-doc").hidden, false);
  await attendi(() => el("st-doc-lista").textContent.includes("Nessuno scontrino nel periodo"));
  assert.equal(w.MEDUZA.setCustom({ from: g, to: g }), null);
  w.MEDUZA_RENDER();
  await attendi(() => d.querySelector(".st-riepilogo"));
  d.activeElement.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  assert.equal(el("st-ov"), null);
  assert.equal(el("sc-root").closest(".app").hasAttribute("inert"), false);
  assert.equal(d.activeElement.dataset.st, "apri");
  await clic("[data-st='apri']");
  assert.ok(d.querySelector(".st-riepilogo"));
  assert.equal(el("st-doc").open, false);
  assert.deepEqual(errori, []);
  console.log("STATS CASSA OK — coperti, conti divisi, dashboard, pagine, ricerca, dettaglio a richiesta, acqua, periodo, vuoti e focus");
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => w.close());