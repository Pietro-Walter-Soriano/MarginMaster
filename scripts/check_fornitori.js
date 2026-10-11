#!/usr/bin/env node
/* MEDUZA · check_fornitori.js — un fornitore, un nome (D-087).
 *
 *   python scripts/seed.py && node scripts/check_fornitori.js     (nessun DB, nessun dato reale)
 *
 * Il cliente: «UNIVERSALAB SRLS e UNIVERSALAB S.R.L.S. sono la stessa cosa: se cambiano solo i
 * punti, o solo maiuscole e minuscole, sono lo stesso fornitore, sempre, e i risultati vanno
 * accorpati». Qui:
 *  1. src/fornitore.js: quali nomi si accorpano e quali no, e quale nome si sceglie;
 *  2. le esatte per fornitore (src/merceologia.js) non guardano punti e maiuscole;
 *  3. nel browser, un benchmark scritto a mano col nome com'era scritto prima si ritrova sul nome
 *     accorpato del payload (views1.js). Fino al 10/10 lo provava col prezzo massimo a mano, che
 *     non c'e' piu' (D-113): il massimo e' quello reale del periodo.
 * Il resto (righe classificate, payload e database con lo stesso nome) lo fanno riclassifica.js,
 * build_reale.js e sync.js chiamando lo stesso `accorpa` sullo stesso fatture.json.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const FORN = require(path.join(ROOT, "src", "fornitore.js"));
const MER = require(path.join(ROOT, "src", "merceologia.js"));
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

/* ---- 1. il modulo ---- */
ok(FORN.chiave("UNIVERSALAB S.R.L.S.") === FORN.chiave("UNIVERSALAB SRLS") && FORN.chiave("universalab  s.r.l.s.") === "UNIVERSALABSRLS",
  "punti, spazi e maiuscole non contano: UNIVERSALAB S.R.L.S. = UNIVERSALAB SRLS = universalab s.r.l.s.");
ok(FORN.chiave("CALLIGARO GIOSUÈ") === FORN.chiave("Calligaro Giosue'"), "nemmeno accenti e apostrofi");
ok(FORN.chiave("CARTARIA LEUCI S.A.S.") !== FORN.chiave("CARTARIA LEUCI S.R.L."),
  "una forma societaria diversa resta un fornitore diverso (S.A.S. non e' S.R.L.)");
const fatt = [
  { fornitore: "UNIVERSALAB SRLS", data: "2026-01-10" },
  { fornitore: "UNIVERSALAB S.R.L.S.", data: "2026-02-10" },
  { fornitore: "Universalab S.r.l.s.", data: "2026-03-10" },
  { fornitore: "UNIVERSALAB S.R.L.S.", data: "2026-04-10" },
  { fornitore: "ALFA SNC", data: "2026-01-01" }, { fornitore: "Alfa S.n.c.", data: "2026-05-01" },
  { fornitore: "BETA SRL", data: "2026-01-01" },
];
const C = FORN.canonizzatore(fatt);
ok(["UNIVERSALAB SRLS", "Universalab S.r.l.s.", "UNIVERSALAB S.R.L.S."].every(x => C.nome(x) === "UNIVERSALAB S.R.L.S."),
  "il nome scelto e' quello usato su piu' fatture: UNIVERSALAB S.R.L.S. (2 su 4)");
ok(C.nome("ALFA SNC") === "Alfa S.n.c." && C.nome("Alfa S.n.c.") === "Alfa S.n.c.", "a parita' di fatture vince il nome piu' recente");
ok(C.nome("BETA SRL") === "BETA SRL" && C.nome("GAMMA SPA") === "GAMMA SPA", "chi si scrive in un modo solo resta com'e'; un nome mai visto torna uguale");
ok(C.gruppi.length === 2 && C.gruppi[0].canonico === "UNIVERSALAB S.R.L.S." && C.gruppi[0].varianti.length === 3,
  "il resoconto elenca solo i fornitori scritti in piu' modi, il piu' usato per primo");
const copia = fatt.map(f => Object.assign({}, f));
FORN.accorpa(copia);
ok(new Set(copia.filter(f => /universalab/i.test(f.fornitore)).map(f => f.fornitore)).size === 1,
  "accorpa riscrive il fornitore di ogni fattura col nome scelto");

/* ---- 2. esatte per fornitore ---- */
const L0 = MER.classificatore(JSON.parse(fs.readFileSync(path.join(ROOT, "config", "merceologia.json"), "utf8")));
const doc = f => L0.classifica("DOC", { totale: 9, fornitore: f });
ok(doc("I MASANIELLI SRLS").sottocategoria === "Pizze e piatti pronti" && doc("i masanielli s.r.l.s.").sottocategoria === "Pizze e piatti pronti",
  "«DOC» di I Masanielli e' la pizza DOC, comunque si scriva il nome del fornitore");
ok(!doc("ENOTECA ROSSI").ok, "«DOC» da un altro fornitore non e' una pizza");

/* ---- 3. nel browser: un benchmark salvato col nome di prima ---- */
const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); process.exit(1); }
const { JSDOM, VirtualConsole } = require("jsdom");
let html = fs.readFileSync(file, "utf8").replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const fine = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  /* nel payload il fornitore ha gia' il nome accorpato */
  [[10, 1.5], [0, 2.2]].forEach(([g, p], i) => DATA.acquisti.push({ numero: "M" + i, data: giorno(g), idSdi: "SDI-M" + i,
    fornitore: "ORTOFRUTTA DI PROVA S.R.L.", totale: p * 10,
    righe: [{ prodotto: "MELE GOLDEN", descrizione: "MELE GOLDEN", categoria: "Ortofrutta", sottocategoria: "Frutta",
      unita: "KG", qty: 10, prezzo_unitario: p, totale: p * 10 }] }));
  /* le macro arrivano col payload vero; senza, il benchmark (D-098) non sa che cosa e' merce */
  DATA.merceologia = Object.assign({}, DATA.merceologia || {}, { macro: { mappa: { Ortofrutta: "FOOD" },
    ordine: [], non_classificato: "NON CLASSIFICATO" } });
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});
const errori = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errori.push(e.message));
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
      k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    /* salvato quando la fattura diceva «Ortofrutta di Prova srl» */
    w.PREZZI_BASE_DB = { "MELE GOLDEN|Ortofrutta di Prova srl|KG": 2 };
    w.fetch = () => Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({}) });
  } });
const w = dom.window;
w.addEventListener("load", () => {
  const D = w.document;
  D.querySelector("#per button[data-k='90']").click();
  D.querySelector("#nav button[data-t='alert']").click();
  const q = D.getElementById("bn-q");
  q.value = "mele golden"; q.dispatchEvent(new w.Event("input"));
  const tr = D.querySelector("#al-bench tbody tr[data-fq]");
  const t = i => tr ? tr.cells[i].textContent.replace(/\s+/g, " ").trim() : "";
  ok(tr && t(1) === "ORTOFRUTTA DI PROVA S.R.L." && /^2,000 € a mano/.test(t(2)),
    "il benchmark salvato su «Ortofrutta di Prova srl» si ritrova sul fornitore accorpato «ORTOFRUTTA DI PROVA S.R.L.» (" + t(2) + ")");
  ok(tr && /1 su 2/.test(t(6)) && /in più \+2,00 € · in meno −5,00 €/.test(t(8)),
    "e conta le forniture sopra il benchmark come prima: 1 su 2, +2,00 / −5,00 € (" + t(8) + ")");
  ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  console.log(ko ? "\nFORNITORI KO — " + ko + "/" + n : "\nFORNITORI OK — " + n + " asserzioni");
  process.exit(ko ? 1 : 0);
});
