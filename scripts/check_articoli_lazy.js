/* python scripts/seed.py && node scripts/check_articoli_lazy.js — bundle reale, dati sintetici. */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");

const html = fs.readFileSync(path.join(__dirname, "../dist/meduza-cruscotto.html"), "utf8")
  .replace(/var DATA = (\{.*\});\s*$/m, (_, json) => {
    const dati = JSON.parse(json), f = dati.acquisti.at(-1), r = f.righe[0];
    dati.acquisti.push({ ...f, numero: "NC-PROVA", idSdi: "NC-PROVA", e_nota_credito: true, totale: -1,
      righe: [{ ...r, gruppo: "Gruppo prova", qty: -0.01, totale: -1 }] });
    return "var DATA = " + JSON.stringify(dati) + ";\n";
  });
const errori = [], richieste = [], budget = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errori.push(e.message));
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
      richieste.push([String(url), opt?.method || "GET"]);
      if (url === "/api/budget_spesa" && opt?.method === "POST") {
        const { livello, voce, importo } = JSON.parse(opt.body);
        const i = budget.findIndex(b => b.livello === livello && b.voce === voce);
        if (i >= 0) budget.splice(i, 1);
        if (importo != null) budget.push({ livello, voce, importo });
        return { status: 200, ok: true, json: async () => ({ ok: true, budget: budget.slice() }) };
      }
      return { status: 404, ok: false, json: async () => ({}), text: async () => "" };
    };
  } });
const w = dom.window, d = w.document;
const pausa = ms => new Promise(r => setTimeout(r, ms));
async function attendi(fn) {
  for (let i = 0; i < 80; i++) { const v = fn(); if (v) return v; await pausa(20); }
  assert.fail("attesa scaduta");
}

(async () => {
  if (d.readyState !== "complete") await new Promise(r => w.addEventListener("load", r, { once: true }));
  const sec = d.getElementById("s-referenze");
  const host = () => [...sec.querySelectorAll("[data-merc-tab]")];
  const righe = () => [...sec.querySelectorAll("[data-merc-tab] tr[data-i]")];
  const cerca = () => sec.querySelector("input[id^='merc-srch-']");
  const tendina = () => sec.querySelector("select[aria-label='Elenco categorie']");
  const apri = h => { for (let p = h; p !== sec; p = p.parentElement) if (p.tagName === "DETAILS") p.open = true; };
  w.MEDUZA_NAV("overview"); await pausa(30);
  const da = richieste.length;
  w.MEDUZA_NAV("referenze"); await pausa(70);
  assert.equal(d.querySelector("#phead h2")?.textContent, "Articoli", "il titolo di pagina resta");
  assert.equal(d.querySelector("#phead p"), null, "nessun sottotitolo in Articoli");
  assert.ok(sec.querySelector("#ar-merc > .sez-b > .art-fisso") && !sec.querySelector("#ar-merc > .sez-h"), "i filtri iniziano subito, senza intestazione interna");
  assert.ok(host().length > 1);
  assert.equal(righe().length, 0, "niente righe o controlli articolo all'ingresso");
  assert.ok(!richieste.slice(da).some(([url]) => /\/api\/(dati|ordini)(\?|$)/.test(url)), "niente download al cambio sezione");
  const cercaTesto = testo => {
    const input = cerca();
    input.value = testo;
    input.dispatchEvent(new w.Event("input", { bubbles: true }));
    return d.getElementById(input.id + "-sug");
  };
  const note = cercaTesto("nota credito");
  assert.ok(note.querySelector("[data-n]")?.textContent.includes("NC-PROVA"), "nota di credito trovata a rami chiusi");
  assert.equal(righe().length, 0, "la ricerca non materializza l'albero durante la digitazione");
  note.querySelector("[data-n]").dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  assert.ok(sec.querySelector("details[id$='-nc'][open]"), "il risultato apre la nota nella scheda corretta");
  d.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  w.MEDUZA_NAV("overview"); w.MEDUZA_NAV("referenze");
  const articolo = w._MEDUZA_INDICE.find(x => x.qty > 0 && x.nome.length > 3);
  const sug = cercaTesto(articolo.nome);
  const pos = sug._hits.indexOf(articolo);
  assert.ok(pos >= 0, "ricerca anche nei rami non montati");
  sug.querySelector(`[data-i='${pos}']`).dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  const riga = await attendi(() => sec.querySelector("tr.evid-riga"));
  assert.equal(w._MEDUZA_INDICE[+riga.dataset.i].nome, articolo.nome);
  d.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  const primo = riga.closest("[data-merc-tab]"), leaf = primo.closest("details");
  assert.equal(host().filter(h => h.firstElementChild).length, 1, "la ricerca monta solo la tabella necessaria");
  const check = riga.querySelector("input[data-sel-k]");
  check.click();
  assert.match(d.querySelector("[data-ms-n]").textContent, /1 articolo selezionato/);
  riga.querySelector("[data-ref-k]").click();
  const prodotto = await attendi(() => d.querySelector("details[data-bs]"));
  assert.deepEqual([...prodotto.querySelectorAll("[data-bs-i]")].map(x => x.dataset.bsI), ["prodotto"]);
  d.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  leaf.open = false; await pausa(40); leaf.open = true; await pausa(40);
  assert.equal(primo.querySelector("tr.evid-riga"), riga, "riapertura riusa la stessa tabella");

  w.MEDUZA_RENDER_TIENI();
  const ripresa = await attendi(() => righe().find(tr => w._MEDUZA_INDICE[+tr.dataset.i].nome === articolo.nome));
  assert.notEqual(ripresa, riga);
  assert.equal(ripresa.querySelector("input[data-sel-k]").checked, true, "ramo e selezione si ripristinano sui dati ridisegnati");
  d.querySelector("[data-ms-no]").click();
  assert.equal(ripresa.querySelector("input[data-sel-k]").checked, false);

  w.MEDUZA_NAV("overview");
  w.MEDUZA_INDIETRO.torna();
  await attendi(() => righe().find(tr => w._MEDUZA_INDICE[+tr.dataset.i].nome === articolo.nome));
  assert.equal(cerca().value, "", "Indietro ripristina il ramo, non la ricerca");

  w.MEDUZA_NAV("overview"); w.MEDUZA_NAV("referenze");
  const l = host().find(h => h.closest("details").dataset.sub && !h.closest("details").hasAttribute("data-grp"));
  assert.ok(l, "il seed contiene una sottocategoria con tabella diretta");
  const ramo = l.closest("details"), sel = tendina();
  sel.value = "sub:" + ramo.dataset.subCat + ":" + ramo.dataset.sub;
  assert.ok(sel.value);
  sel.dispatchEvent(new w.Event("change", { bubbles: true }));
  await attendi(() => l.querySelector("tbody tr"));
  assert.ok(ramo.open && l.closest("[data-macro]").open, "il filtro categoria apre e monta la destinazione");
  d.getElementById(sel.id + "-clr").click();

  const altro = host().find(h => h !== l && !h.firstElementChild);
  const foglia = altro.closest("details");
  for (let p = foglia.parentElement; p !== sec; p = p.parentElement) if (p.tagName === "DETAILS") p.open = true;
  foglia.querySelector("summary").click();
  assert.ok(altro.querySelector("tr[data-i]"), "il clic monta la tabella prima del prossimo disegno");
  assert.ok(altro.querySelector("input[data-base-k]"), "i campi benchmark arrivano col ramo");

  const forn = articolo.fornitori[0];
  d.getElementById("merc-forn-btn").click();
  const voce = [...d.querySelectorAll("[data-forn-i]")].find(x => x.textContent.trim() === forn);
  assert.ok(voce);
  voce.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  await attendi(() => righe().some(tr => !tr.hidden && !tr.closest("details[hidden]")));
  assert.ok(righe().filter(tr => !tr.hidden && !tr.closest("details[hidden]")).every(tr => w._MEDUZA_INDICE[+tr.dataset.i].fornitori.includes(forn)));
  const ord = sec.querySelector("[data-merc-col='prezzo']"); ord.click();
  assert.equal(ord.dataset.dir, "giu");
  for (const h of host()) apri(h);
  await pausa(120);
  assert.equal(sec.querySelector(".mt-s .mt-livello").textContent, "Sottocategoria");
  assert.equal(sec.querySelector(".mt-g .mt-livello").textContent, "Gruppo");
  for (const livello of ["macro", "categoria", "sottocategoria"]) {
    const editor = sec.querySelector(`.bs-albero-card[data-bs-liv='${livello}']`);
    assert.ok(editor.hidden && !editor.children.length, "editor montato solo al clic");
    const voce = editor.dataset.bsVoce;
    const btn = editor.previousElementSibling.querySelector("[data-bs-apri]");
    for (let p = editor.parentElement; p !== sec; p = p.parentElement) if (p.tagName === "DETAILS") p.open = true;
    btn.click();
    assert.equal(btn.getAttribute("aria-expanded"), "true");
    assert.equal(editor.hidden, false);
    const input = editor.querySelector("[data-bs-i]");
    assert.equal(d.activeElement, input);
    input.value = "1.250,50";
    input.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await attendi(() => !editor.isConnected);
    assert.deepEqual(budget.find(b => b.livello === livello), { livello, voce, importo: 1250.5 });
    const aggiornato = [...sec.querySelectorAll(".bs-albero-card")].find(x => x.dataset.bsLiv === livello && x.dataset.bsVoce === voce);
    assert.match(aggiornato.previousElementSibling.querySelector("[data-bs-apri]").textContent, /1\.?250,50/);
  }
  assert.deepEqual(errori, []);
  console.log("ARTICOLI LAZY OK — ingresso, ricerca, note di credito, filtri, benchmark, selezione, ripristino e ordinamento");
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(async () => { await pausa(50); w.close(); });