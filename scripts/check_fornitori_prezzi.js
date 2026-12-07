/* python scripts/seed.py && node scripts/check_fornitori_prezzi.js — bundle e fatture sintetiche. */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");
const AF = require("../src/affidabilita.js");
const P = require("../api/_lib/permessi.js");

const fornitore = "Pescheria Verifica D317", parziale = "Fornitore Parziale D317", stabile = "Prezzi Fermi D317";
const giorni = ["2026-07-01", "2026-07-02", "2026-07-03"];
const righe = [];
function serie(f, prodotto, unita, prezzi) {
  prezzi.forEach((p, i) => righe.push({ fornitore: f, prodotto, unita, data: giorni[i], p, t: p * 10, sdi: String(93000001 + righe.length) }));
}
serie(fornitore, "Polpo d’Altura", "KG", [10, 12, 9]);
serie(fornitore, "Polpo d’Altura", "PZ", [20, 20, 20]);
serie(fornitore, "Orata", "KG", [10, 10, 11]);
serie(fornitore, "Pezzatura singola", "KG", [6]);
serie(fornitore, "Cauzione cassa", "PZ", [2, 10]);
for (let i = 1; i <= 26; i++) serie(parziale, "Prodotto " + String(i).padStart(2, "0"), "PZ", [4, 5]);
serie(stabile, "Prezzo stabile", "KG", [10, 10.05, 10]);
const s = AF.serie(righe, true).find(x => x.unita === "KG" && x.prodotto === "Polpo d’Altura");
assert.deepEqual(s.variazioni.map(v => [v.prima, v.dopo, v.pc, v.sdiDopo]), [[10, 12, 20, "93000002"], [12, 9, -25, "93000003"]]);
assert.equal(s.extra - s.ribasso, 10);
assert.ok(!Object.hasOwn(AF.serie(righe)[0], "variazioni"), "i dettagli si costruiscono solo quando richiesti");
assert.deepEqual(AF.serie(righe.filter(r => r.fornitore === stabile), true)[0].variazioni, [], "la tolleranza resta invariata");

const html = fs.readFileSync(path.join(__dirname, "../dist/meduza-cruscotto.html"), "utf8")
  .replace(/var DATA = (\{.*\});\s*$/m, (_, json) => {
    const dati = JSON.parse(json);
    for (const r of righe) dati.acquisti.push({ idSdi: r.sdi, data: r.data, fornitore: r.fornitore, totale: r.t,
      righe: [{ prodotto: r.prodotto, descrizione: r.prodotto, unita: r.unita, qty: 10, totale: r.t, categoria: "Pesce" }] });
    return "var DATA = " + JSON.stringify(dati) + ";\n";
  });
const errori = [], vc = new VirtualConsole();
vc.on("jsdomError", e => errori.push(e.message));
const { window: w } = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.MEDUZA_SESSIONE = { livello: 1, utente: "prova", locale: "meduza", permessi: P.effettivi(1, {}) };
    w.requestAnimationFrame = cb => w.setTimeout(() => cb(w.performance.now()), 16);
    w.cancelAnimationFrame = id => w.clearTimeout(id);
    w.scrollTo = w.scrollBy = w.Element.prototype.scrollIntoView = noop;
    w.HTMLCanvasElement.prototype.getContext = function () {
      return new Proxy({ canvas: this, measureText: () => ({ width: 10 }), createLinearGradient: () => ({ addColorStop: noop }), createRadialGradient: () => ({ addColorStop: noop }) },
        { get: (t, k) => k in t ? t[k] : noop });
    };
    w.fetch = async url => ({ ok: url === "/api/fornitori", status: url === "/api/fornitori" ? 200 : 404,
      json: async () => ({ schede: [], documenti: [], obiettivi: [], resi: [] }), text: async () => "" });
  } });
const d = w.document, q = s => d.querySelector(s), qa = s => [...d.querySelectorAll(s)];
const click = s => { assert.ok(q(s), s); q(s).click(); };
const cambia = (sel, valore, ev = "change") => { const x = q(sel); x.value = valore; x.dispatchEvent(new w.Event(ev, { bubbles: true })); };
const righeViste = () => qa("#fo-px-r tbody tr");
async function attendi(fn) {
  for (let i = 0; i < 90; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 20)); }
  assert.fail("attesa scaduta");
}

(async () => {
  if (d.readyState !== "complete") await new Promise(r => w.addEventListener("load", r, { once: true }));
  w.MEDUZA_NAV("fornitori");
  await attendi(() => q("#fo-q"));
  cambia("#fo-q", "D317", "input");
  const chiave = w.MEDUZA_FORNITORI._chiave;
  const bottone = f => "[data-fo-apri='" + chiave(f) + "']";
  await attendi(() => q(bottone(fornitore))?.closest("tr").querySelector("[data-lab='Rincaro medio']")?.textContent.includes("%"));
  click("[data-fo-ord='impatto']");
  assert.equal(q("[data-fo-ord='impatto']").closest("th").getAttribute("aria-sort"), "descending");
  assert.equal(d.activeElement, q("[data-fo-ord='impatto']"));
  const riga = q(bottone(fornitore)).closest("tr"), valore = l => riga.querySelector("[data-lab='" + l + "']").textContent;
  assert.match(valore("Impatto netto sulla spesa"), /\+20,00/);
  click(bottone(fornitore));
  assert.equal(q("[data-fo-sez='variazioni']").getAttribute("aria-pressed"), "true");
  assert.equal(d.activeElement.id, "fo-scheda-titolo");
  d.activeElement.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
  assert.equal(d.activeElement, q("[data-fo='chiudi']"));
  const schedaAttiva = k => assert.deepEqual(qa(".fo-scheda-nav [aria-pressed='true']").map(b => b.dataset.foSez), [k]);
  schedaAttiva("variazioni");
  assert.equal(w.getComputedStyle(q("#fo-sez-variazioni")).fontWeight, "700", "la scheda attiva ha uno stile visibile");
  click("#fo-sez-anagrafica"); schedaAttiva("anagrafica");
  click("#fo-sez-variazioni"); schedaAttiva("variazioni");
  for (const [id, l] of [["rincaro", "Rincaro medio"], ["impatto", "Impatto netto sulla spesa"], ["punteggio", "Punteggio"], ["spesa", "Spesa"]])
    assert.equal(q("[data-fo-kpi='" + id + "'] .sa-kv").textContent, valore(l));
  assert.equal(q("[data-fo-kpi='punteggio'] .sa-ks").textContent, valore("Giudizio"));
  assert.match(q("[data-fo-kpi='spesa'] .sa-ks").textContent, /^\d/);
  assert.equal(righeViste().length, 4, "unità separate, inclusi prodotti stabili e con un solo prezzo; no cauzione");
  assert.match(q(".fo-prezzi-conti").textContent, /\+30,00.*−10,00/);
  click("[data-fo-px-vista='storico']");
  assert.equal(righeViste().length, 3);
  assert.ok(q("#fo-px-r a[href*='sdi=93000003']"), "il prezzo porta alla sua fattura");
  cambia("#fo-px-tipo", "giu");
  assert.equal(righeViste().length, 1);
  assert.match(righeViste()[0].textContent, /−25%.*Ribasso/);
  cambia("#fo-px-ord", "variazione");
  cambia("#fo-px-tipo", "");
  assert.match(righeViste()[0].textContent, /−25%/);
  q("#fo-px-q").focus(); cambia("#fo-px-q", "orata kg", "input");
  await attendi(() => righeViste().length === 1 && /Orata/.test(righeViste()[0].textContent));
  assert.equal(d.activeElement.id, "fo-px-q", "la ricerca non perde il focus");
  cambia("#fo-px-q", "", "input"); click("[data-fo-px-vista='prodotti']");
  cambia("#fo-px-q", "kg", "input"); cambia("#fo-px-ord", "nome");
  assert.equal(righeViste().length, 3);
  const polpo = righeViste().find(r => /Polpo.*KG/.test(r.textContent));
  q("#fo-ov").scrollTop = 120;
  polpo.querySelector("[data-fo-px-prodotto]").click();
  assert.equal(righeViste().length, 2, "il dettaglio di un prodotto non mescola le unità");
  assert.match(q("#fo-px-testa").textContent, /Torna a tutti i prodotti.*Variazioni di Polpo.*KG/);
  assert.equal(d.activeElement, q("#fo-px-titolo"));
  assert.equal(q("#fo-px-q"), null, "nel dettaglio il prodotto è già scelto");
  cambia("#fo-px-tipo", "giu");
  assert.equal(righeViste().length, 1);
  click("[data-fo='px-tutti']");
  assert.equal(righeViste().length, 3);
  assert.equal(q("#fo-px-prodotti").getAttribute("aria-pressed"), "true");
  assert.equal(q("#fo-px-q").value, "kg");
  assert.equal(q("#fo-px-tipo").value, "");
  assert.equal(q("#fo-px-ord").value, "nome");
  assert.equal(q("#fo-ov").scrollTop, 120);
  assert.match(d.activeElement.getAttribute("aria-label"), /Variazioni di Polpo.*KG/);
  assert.equal(q("#fo-px-indietro"), null);
  q("#fo-px-q").dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  assert.ok(!q("#fo-scheda"));
  assert.equal(d.activeElement, q(bottone(fornitore)), "chiusura con ritorno del focus");
  click(bottone(parziale)); click("[data-fo-px-vista='storico']");
  assert.equal(righeViste().length, 25);
  assert.equal(q("[data-fo-kpi='rincaro'] .sa-kv").textContent, "—");
  assert.match(q("[data-fo-kpi='impatto'] .sa-kv").textContent, /\+260,00/);
  click("[data-fo='px-altri']"); assert.equal(righeViste().length, 26);
  click("[data-fo='chiudi']"); click(bottone(stabile)); click("[data-fo-px-vista='storico']");
  assert.match(q("[data-fo-kpi='impatto'] .sa-kv").textContent, /0,00/);
  assert.match(q("#fo-px-r").textContent, /Nessun rincaro o ribasso/);
  click("[data-fo='chiudi']");
  w.MEDUZA.setCustom({ from: giorni[0], to: giorni[0] });
  w.MEDUZA_RENDER_TIENI();
  await attendi(() => q(bottone(fornitore))?.closest("tr").querySelector("[data-lab='Impatto netto sulla spesa']")?.textContent === "—");
  click(bottone(fornitore));
  assert.equal(q("[data-fo-kpi='impatto'] .sa-kv").textContent, "—", "cambiando periodo si ricalcolano elenco e scheda");
  click("[data-fo-px-vista='storico']");
  assert.equal(righeViste().length, 0);
  assert.deepEqual(errori, []);
  console.log("FORNITORI PREZZI OK — riepiloghi uguali, unità separate, storico, documenti, filtri, paginazione e focus");
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => w.close());