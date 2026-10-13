#!/usr/bin/env node
/* MEDUZA · check_prezzo_max.js — il prezzo MASSIMO del benchmark e' quello reale del periodo (D-113).
 *
 *   python scripts/seed.py && node scripts/check_prezzo_max.js     (dati sintetici, nessun DB)
 *
 * Fino al 10/10 (D-083) la colonna «Prezzo massimo» era un campo da scrivere a mano, con un
 * suggerimento e un avviso. Walter, 11/10: «massimo prezzo non deve essere inserito a mano, ma deve
 * apparire quello reale, nel periodo». Sull'app vera in JSDOM, Alert prezzi › Benchmark:
 *  - la colonna «Massimo» c'e' e non ha campi, ne' «usa», ne' «⚠ sopra il massimo»;
 *  - dice il prezzo piu' alto pagato nel periodo, quanto sta sopra il benchmark, quando, e la
 *    fattura di quel prezzo; a parita' vale il piu' recente;
 *  - un massimo scritto a mano prima (ancora in prezzi_base.massimo) non si legge piu';
 *  - niente parte verso /api/prezzi_base.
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

/* Tre forniture di MELE GOLDEN a chili, in salita: 1,50 · 1,80 · 2,20 €/KG, 10 kg l'una. PERE
   ABATE: 2,00 · 1,50 · 2,00, il massimo due volte (vale l'ultima). */
const K = "MELE GOLDEN|ORTOFRUTTA DI PROVA|KG";
let FINE = null, GIORNO = null;
let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const fine = FINE = DATA.meta.periodo.a;
  const giorno = GIORNO = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  const compra = (desc, sdi, g, p) => DATA.acquisti.push({ numero: sdi, data: giorno(g),
    idSdi: sdi, fornitore: "ORTOFRUTTA DI PROVA", totale: p * 10,
    righe: [{ prodotto: desc, descrizione: desc, categoria: "Ortofrutta", sottocategoria: "Frutta",
      unita: "KG", qty: 10, prezzo_unitario: p, totale: p * 10 }] });
  [[10, 1.5], [5, 1.8], [0, 2.2]].forEach(([g, p], i) => compra("MELE GOLDEN", "SDI-MELE-" + i, g, p));
  [[8, 2], [4, 1.5], [1, 2]].forEach(([g, p], i) => compra("PERE ABATE", "SDI-PERE-" + i, g, p));
  /* le macro arrivano col payload vero; senza, il benchmark (D-098) non sa che cosa e' merce */
  DATA.merceologia = Object.assign({}, DATA.merceologia || {}, { macro: { mappa: { Ortofrutta: "FOOD" },
    ordine: [], non_classificato: "NON CLASSIFICATO" } });
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});

const errori = [], posta = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errori.push(e.message));
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
      k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    w.Element.prototype.scrollIntoView = noop;
    /* un massimo scritto a mano col vecchio campo (D-083): resta nel DB, ma non si legge piu' */
    w.PREZZI_BASE_MAX = { [K]: 2 };
    w.fetch = (url, o) => {
      if (o && o.method === "POST") posta.push(String(url));
      return Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non previsto: " + url }) });
    };
  } });
const w = dom.window;
const pausa = ms => new Promise(r => setTimeout(r, ms));
const dIT = iso => iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4);

w.addEventListener("load", async () => {
  const D = w.document;
  D.querySelector("#per button[data-k='90']").click();
  D.querySelector("#nav button[data-t='alert']").click();
  const tx = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const sez = () => D.getElementById("al-bench");
  const q = sez().querySelector("#bn-q");
  q.value = "ortofrutta di prova"; q.dispatchEvent(new w.Event("input"));
  await pausa(20);
  const riga = desc => [...sez().querySelectorAll("tbody tr[data-fq]")].find(tr => tr.cells[0].textContent.indexOf(desc) === 0);
  const th = [...sez().querySelectorAll("table.bn-t thead th")].map(tx);
  ok(th[3] === "Massimo ⇅" && !th.some(t => /Prezzo massimo/.test(t)), "la colonna si chiama «Massimo» (" + th[3] + ")");
  const mele = riga("MELE GOLDEN");
  ok(!!mele, "la riga delle MELE GOLDEN c'e'");
  const cM = mele ? mele.cells[3] : null;
  ok(cM && !cM.querySelector("input") && !cM.querySelector("button") && !/usa|media/.test(tx(cM)),
    "niente da scrivere: nessun campo, nessun «usa (media)» (" + tx(cM) + ")");
  /* D-131: la data non sta più nella cella, ma nel tooltip del 📄 della fattura */
  const fM = cM && cM.querySelector("a[data-bn-fatt]");
  ok(cM && /^2,200 € 📄\+46,7%$/.test(tx(cM)) && fM && fM.title.indexOf(dIT(FINE)) >= 0,
    "il massimo è il prezzo più alto pagato nel periodo: 2,200 € col 📄 della fattura del " + dIT(FINE) + ", +46,7% sotto");
  const a = cM && cM.querySelector("a[data-bn-fatt]");
  ok(a && /sdi=SDI-MELE-2/.test(a.getAttribute("href")) && a.target === "_blank", "e la fattura di quel prezzo si apre a un clic");
  ok(mele && !mele.classList.contains("rw") && !/sopra il massimo/.test(tx(mele)) && !sez().querySelector(".gapb"),
    "il massimo scritto a mano prima (2,00) non si legge più: nessun «⚠ sopra il massimo», nessun avviso");
  const pere = riga("PERE ABATE");
  const fP = pere && pere.cells[3].querySelector("a[data-bn-fatt]");
  ok(pere && /^2,000 € 📄\+33,3%$/.test(tx(pere.cells[3])) && fP && fP.title.indexOf(dIT(GIORNO(1))) >= 0,
    "a parità vale il più recente: PERE 2,00 il " + dIT(GIORNO(1)) + " (" + tx(pere && pere.cells[3]) + ")");
  /* ordinare per «Massimo»: per quanto sta sopra il benchmark */
  sez().querySelector("thead th[data-bn-ord='3']").click();
  const ordine = [...sez().querySelectorAll("tbody tr[data-fq]")].map(tr => tr.cells[0].querySelector("b").textContent);
  ok(ordine.indexOf("MELE GOLDEN") < ordine.indexOf("PERE ABATE") && /▼/.test(tx(sez().querySelector("thead th[data-bn-ord='3']"))),
    "ordinati per Massimo: prima le mele (+46,7%), poi le pere (+33,3%)");
  ok(!posta.length, "niente parte verso /api/prezzi_base (" + posta.join(", ") + ")");

  ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  console.log(ko ? "\nPREZZO MASSIMO KO — " + ko + "/" + n : "\nPREZZO MASSIMO OK — " + n + " asserzioni");
  process.exit(ko ? 1 : 0);
});
