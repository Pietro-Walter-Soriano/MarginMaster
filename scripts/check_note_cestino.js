#!/usr/bin/env node
/* MEDUZA · check_note_cestino.js — le «Note» di fattura (righe a 0 € con un promemoria) stanno nel cestino, non in Articoli (26/10).
 *
 *   python scripts/seed.py && node scripts/check_note_cestino.js     (dati sintetici, nessun DB)
 *
 * Sull'app vera in JSDOM, con quattro righe aggiunte ai dati:
 *  - «*** Note: RITIRARE VUOTI ACQUA E PEDANA» a 0 €       -> cestino, non nell'albero, non fra gli articoli;
 *  - «Note: lasciare in cella» a 0 €                       -> cestino;
 *  - un omaggio vero a 0 € («OMAGGIO PROVA»)               -> resta un articolo (non comincia per *** o Note:);
 *  - una riga con «Note:» ma con una spesa (12 €)          -> resta un articolo (ha un importo).
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const file = path.join(__dirname, "..", "dist", "meduza-cruscotto.html");
if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); process.exit(1); }
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const f = DATA.acquisti[DATA.acquisti.length - 1];     // la piu' recente: sta di sicuro nel periodo mostrato
  const base = f.righe[0];
  const riga = (desc, tot) => Object.assign({}, base, { prodotto: desc, descrizione: desc, qty: tot ? 1 : 0, totale: tot, prezzo_unitario: 0 });
  f.righe.push(riga("*** Note: RITIRARE VUOTI ACQUA E PEDANA", 0));
  f.righe.push(riga("Note: lasciare in cella", 0));
  f.righe.push(riga("OMAGGIO PROVA", 0));
  f.righe.push(riga("Note: spesa vera", 12));
  return "var DATA = " + JSON.stringify(DATA) + ";" + String.fromCharCode(10);
});

const errori = [];
const vc = new VirtualConsole(); vc.on("jsdomError", e => errori.push(e.message));
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc, beforeParse(w) {
  const noop = () => {};
  w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
  w.Element.prototype.scrollIntoView = noop;
  w.fetch = () => Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({}) });
}});
const w = dom.window;
const txt = el => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");

setTimeout(() => {
  const D = w.document;
  D.querySelector("#nav button[data-t='referenze']").click();
  setTimeout(() => {
    const nomiAlbero = [...D.querySelectorAll("#s-referenze [data-ref-k]")].map(e => e.dataset.refK.split("|")[0].replace(/\s+/g, " "));
    const ha = t => nomiAlbero.some(x => x.toUpperCase().indexOf(t.toUpperCase()) === 0);
    ok(!ha("*** Note"), "la nota «*** Note: RITIRARE VUOTI…» non e' fra gli articoli");
    ok(!ha("Note: lasciare"), "la nota «Note: lasciare in cella» non e' fra gli articoli");
    ok(ha("OMAGGIO PROVA"), "un omaggio a 0 € resta un articolo");
    ok(ha("Note: spesa vera"), "una riga «Note:» con una spesa resta un articolo");

    const c = D.getElementById("ar-cestino");
    ok(!!c && /Cestino/.test(txt(c.querySelector("summary"))) && /2 note/.test(txt(c.querySelector("summary"))), "il cestino c'e' e dice 2 note: «" + txt(c && c.querySelector("summary")) + "»");
    ok(!!c && /RITIRARE VUOTI ACQUA E PEDANA/.test(txt(c)) && /lasciare in cella/.test(txt(c)), "il cestino elenca il testo delle note");
    ok(!!c && !/OMAGGIO PROVA/.test(txt(c)) && !/spesa vera/.test(txt(c)), "e non l'omaggio ne' la riga con la spesa");
    ok(!!c && c.querySelectorAll("tr[data-ff-url]").length === 2, "ogni riga del cestino apre la fattura da cui viene");
    ok(!D.querySelector("details.lv [data-ref-k]") || ![...D.querySelectorAll("details.lv summary")].some(s => /Note:/.test(s.textContent)), "nessun ramo dell'albero porta il nome «Note»");
    ok(!errori.length, "nessun errore JavaScript" + (errori.length ? " — " + errori[0] : ""));

    console.log(ko ? "\n✗ " + ko + " su " + n + " falliti" : "\n✓ " + n + " controlli verdi");
    process.exit(ko ? 1 : 0);
  }, 1500);
}, 800);
