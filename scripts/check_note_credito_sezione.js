#!/usr/bin/env node
/* MEDUZA · check_note_credito_sezione.js — le note di credito di un articolo hanno una sezione loro (29/10).
 *   python scripts/seed.py && node scripts/check_note_credito_sezione.js
 *
 * Walter: «note di credito per il prodotto va messo in una sezione dedicata come la lista delle fatture». La scheda di un articolo
 * con un reso mostra: il riepilogo («Al netto di 1 nota di credito…») SENZA piu' l'elenco dentro, e sotto «Fatture di questo
 * articolo» una sezione richiusa «Note di credito di questo articolo nel periodo», con una riga per documento, il clic sulla riga
 * che apre l'originale, e il totale nell'intestazione. Un articolo senza resi non ha la sezione.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");
const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const att = ms => new Promise(f => setTimeout(f, ms));
const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); process.exit(1); }
const FORN = "ITTICA PROVA SRL";
let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const fine = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  for (const f of DATA.acquisti) f.righe = f.righe.filter(r => r.sottocategoria !== "Crostacei");
  const doc = (g, num, prod, qty, tot, nc) => DATA.acquisti.push({ numero: num, data: giorno(g), idSdi: "SDI-" + num, fornitore: FORN, totale: tot,
    e_nota_credito: !!nc, righe: [{ prodotto: prod, categoria: "Pesce", sottocategoria: "Crostacei", gruppo: "Scampi", unita: "KG", qty, totale: tot }] });
  doc(20, "F-100", "SCAMPI RESO PROVA", 50, 1000);
  doc(10, "F-101", "SCAMPI RESO PROVA", 20, 420);
  doc(6, "NC-7", "SCAMPI RESO PROVA", -5, -105, true);
  doc(3, "NC-9", "SCAMPI RESO PROVA", -2, -40, true);
  doc(8, "F-102", "SCAMPI SENZA RESO", 10, 200);
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  const M0 = DATA.merceologia || {}, E0 = M0.emoji || {};
  DATA.merceologia = Object.assign({}, M0, { macro: { mappa: { Pesce: "FOOD" } }, emoji: Object.assign({}, E0) });
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});
const errori = [], vc = new VirtualConsole();
vc.on("jsdomError", e => { if (!/scrollIntoView/.test(String(e.message))) errori.push(String(e.message || e).slice(0, 160)); });
const aperti = [];
const dom = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    w.Element.prototype.scrollIntoView = noop; w.confirm = () => true; w.alert = noop; w.scrollTo = noop;
    w.open = u => { aperti.push(String(u)); return null; };
    w.MEDUZA_SESSIONE = { utente: "prova", livello: 1, locale: "meduza", locali: ["meduza"], nascoste: [],
      permessi: { contabili: true, totali_categorie: true, promemoria: true, prezzi_base: true } };
    w.fetch = () => Promise.resolve({ ok: false, status: 404, json: async () => ({ errore: "non in prova" }) });
  } });

dom.window.addEventListener("load", async () => {
  const w = dom.window, D = w.document;
  const tx = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  D.querySelector("#per button[data-k='90']").click();
  D.querySelector("#nav button[data-t='referenze']").click();
  await att(100);
  const scheda = () => D.getElementById("mdz-scheda-art-inner");

  w.MEDUZA_APRI_ARTICOLO({ prodotto: "SCAMPI RESO PROVA", fornitore: FORN });
  await att(100);
  const s = scheda();
  ok(!!s && /SCAMPI RESO PROVA/.test(tx(s)), "si apre la scheda dell'articolo con i resi");
  const sez = s && s.querySelector("details[id$='-nc']");
  ok(!!sez, "c'e' la sezione «Note di credito di questo articolo»");
  ok(sez && !sez.open, "...richiusa di default, come l'elenco delle fatture");
  const testa = tx(sez && sez.querySelector("summary"));
  ok(/Note di credito di questo articolo nel periodo/.test(testa) && /2 documenti/.test(testa) && /7/.test(testa) && /145/.test(testa),
    "l'intestazione dice documenti, quantita' e importo: 2 documenti, 7 KG, 145 € (" + testa + ")");
  const righe = sez ? [...sez.querySelectorAll("tbody tr")] : [];
  ok(righe.length === 2, "una riga per nota di credito: " + righe.length);
  ok(righe[0] && /NC-9/.test(tx(righe[0])) && /NC-7/.test(tx(righe[1])), "dalla piu' recente: NC-9 poi NC-7");
  ok(righe[0] && /-40|−40/.test(tx(righe[0])) && /-2|−2/.test(tx(righe[0])), "ogni riga ha quantita' e importo col meno");
  ok(righe.every(tr => tr.hasAttribute("data-ff-url") && tr.classList.contains("ff-click")), "ogni riga e' cliccabile e porta all'originale");
  righe[0] && righe[0].click();
  ok(aperti.length === 1 && /SDI-NC-9/.test(aperti[0]), "il clic su una riga apre la nota di credito originale (" + aperti[0] + ")");

  /* il riepilogo resta, ma senza l'elenco di documenti dentro */
  const rie = [...s.querySelectorAll(".sd")].find(e => /Al netto di/.test(tx(e)));
  ok(rie && /Al netto di 2 note di credito o resi/.test(tx(rie)), "il riepilogo «Al netto di 2 note di credito o resi» resta");
  ok(rie && !rie.querySelector("ul") && !/apri/.test(tx(rie)), "...ma senza piu' l'elenco dei documenti dentro (ora sta nella sezione)");

  /* l'elenco delle fatture e' una sezione a parte, vicina */
  const ff = s.querySelector("details[id$='-ff']");
  ok(ff && sez && ff.nextElementSibling === sez, "la sezione sta subito sotto l'elenco delle fatture");

  /* un articolo senza resi non ha la sezione */
  w.MEDUZA_APRI_ARTICOLO({ prodotto: "SCAMPI SENZA RESO", fornitore: FORN });
  await att(100);
  ok(scheda() && /SCAMPI SENZA RESO/.test(tx(scheda())) && !scheda().querySelector("details[id$='-nc']"), "un articolo senza resi non ha la sezione");

  ok(errori.length === 0, "nessun errore JS" + (errori.length ? ": " + errori[0] : ""));
  console.log(ko ? "\n✗ " + ko + " su " + n + " falliti" : "\n✓ " + n + " controlli verdi");
  process.exit(ko ? 1 : 0);
});
