#!/usr/bin/env node
/* MEDUZA · check_filtri_periodo.js — le scelte restano quando cambi il periodo (07/10).
 *
 *   python scripts/seed.py && node scripts/check_filtri_periodo.js     (dati sintetici, nessun DB)
 *
 * Richiesta del cliente: «non deve cambiare categoria selezionata se cambio range data: in ogni
 * sezione il cambio data non deve resettare nessuna scelta o scritta nella barra di ricerca», e
 * «fornitore e barra di ricerca collegati: non posso cercare prodotti che non appartengono al
 * fornitore selezionato». Si pretende che:
 *   1. Articoli: ricerca, categoria, fornitore e A→Z restino dopo un cambio di periodo, e il
 *      ramo della categoria scelta torni aperto;
 *   2. Articoli: con un fornitore scelto la ricerca proponga solo i suoi articoli;
 *   3. Promemoria: ricerca e ordine restino;
 *   4. Alert › Confronto prezzi: il testo della barra resti.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); process.exit(1); }
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

const errori = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errori.push(e.message));
const dom = new JSDOM(fs.readFileSync(file, "utf8"), { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
      k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    w.fetch = () => Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
  } });
const w = dom.window;
const dopo = ms => new Promise(r => setTimeout(r, ms));

w.addEventListener("load", async () => {
  const D = w.document;
  const vai = t => D.querySelector("#nav button[data-t='" + t + "']").click();
  const periodo = k => D.querySelector("#per button[data-k='" + k + "']").click();
  const scrivi = (el, v) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); };
  periodo("90");
  vai("referenze");

  /* ---------------------------------------------------------------- 1. Articoli */
  const cerca = () => D.querySelector("input[id^='merc-srch-']:not([id$='-cat'])");
  const cat = () => D.querySelector("select[id^='merc-srch-'][id$='-cat']");
  const idx = w._MEDUZA_INDICE;
  const forn = idx[0].fornitori[0];
  /* un articolo che QUEL fornitore non vende, con un nome che non contiene il suo */
  const altro = idx.find(x => !(x.fornitori || []).includes(forn)
    && !String(x.nome).toLowerCase().includes(String(forn).toLowerCase()));
  const suo = idx.find(x => (x.fornitori || []).includes(forn));
  const catVal = "cat:" + suo.cat;

  cat().value = catVal; cat().dispatchEvent(new w.Event("change", { bubbles: true }));
  D.getElementById("merc-forn-btn").click();
  const voce = [...D.querySelectorAll("#merc-forn-list [data-forn-i]")].find(el => el.textContent === forn);
  voce.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true }));
  D.querySelector("[data-merc-sort='nome']").click();

  /* 2. con il fornitore scelto, finche' NON si scrive, l'albero mostra solo i suoi articoli (scrivere un nome nuovo azzera i filtri, qui sotto) */
  const sug = () => D.querySelector("div[id^='merc-srch-'][id$='-sug']");
  const nomi = () => [...sug().querySelectorAll("[data-i] > div:first-child")].map(e => e.textContent);

  periodo("30");
  await dopo(30);
  ok(cerca() && cerca().value === "", "dopo il cambio di periodo la barra di ricerca e' com'era (vuota)");
  ok(cat() && cat().value === catVal, "la categoria scelta resta (" + (cat() && cat().value) + ")");
  const ramo = D.querySelector("details[data-cat='" + suo.cat + "']");
  ok(ramo && ramo.open, "e il suo ramo torna aperto");
  ok(/Fornitore: /.test(D.getElementById("merc-forn-btn").textContent)
    && D.getElementById("merc-forn-btn").textContent.includes(forn), "il fornitore scelto resta");
  ok(D.querySelector("[data-merc-sort='nome']").title.startsWith("Torna"), "A→Z resta acceso");
  const nascoste = [...D.querySelectorAll("tr[data-i]")].filter(tr => !tr.hidden)
    .every(tr => (w._MEDUZA_INDICE[+tr.dataset.i].fornitori || []).includes(forn));
  ok(nascoste, "e l'albero mostra ancora solo i suoi articoli");
  /* 26/10: cercando un nome NUOVO la ricerca va su TUTTE le categorie e su tutti i fornitori */
  scrivi(cerca(), altro.nome);
  ok(cat().value === "" && D.getElementById("merc-forn-btn").textContent.trim() === "Fornitore ▾",
    "scrivendo un nome nuovo categoria e fornitore scelti prima si azzerano");
  ok(nomi().includes(altro.nome), "...e «" + altro.nome + "» (di un altro fornitore, di un'altra categoria) si trova");
  ok([...D.querySelectorAll("tr[data-i]")].every(tr => !tr.hidden), "...e l'albero non e' piu' ristretto al fornitore di prima");
  D.querySelector("button[id^='merc-srch-'][id$='-clr']").click();
  periodo("90");
  await dopo(30);
  ok(cerca().value === "" && cat().value === "", "cancellata la ricerca, al periodo dopo resta cancellata");

  /* --------------------------------------------------------------- 3. Promemoria */
  vai("promemoria");
  const pq = () => D.getElementById("prm-search-q");
  if (pq()) {
    scrivi(pq(), "abc");
    D.getElementById("prm-sort-forn").click();
    periodo("30");
    await dopo(30);
    ok(pq().value === "abc", "Promemoria: la ricerca resta dopo il cambio di periodo");
    ok(D.getElementById("prm-sort-forn").style.background.indexOf("acc") >= 0, "Promemoria: l'ordine per fornitore resta");
  } else ok(false, "Promemoria: manca la barra di ricerca");

  /* ---------------------------------------------------------- 4. Confronto prezzi */
  vai("alert");
  const ci = () => D.querySelector("input[id^='al-cfr-'][id$='-inp']");
  if (ci()) {
    scrivi(ci(), "olio");
    periodo("90");
    await dopo(30);
    ok(ci().value === "olio", "Alert › Confronto prezzi: il testo della barra resta dopo il cambio di periodo");
  } else ok(false, "Alert: manca la barra del confronto");

  ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
});
