#!/usr/bin/env node
/* MEDUZA · check_confronto_date.js — il Confronto prezzi, una riga per ogni data d'acquisto (D-102).
 *
 *   python scripts/seed.py && node scripts/check_confronto_date.js     (dati sintetici, nessun DB)
 *
 * Il cliente, 08/10: «se confronto 2 prodotti la data a sinistra e' una sola, facendo pensare che
 * nella stessa data ci siano state 2 fatture; mostrare tutte le date, facendo risaltare a quale data
 * appartiene quel prezzo; sotto un grafico preciso; ogni prodotto si apre come in Articoli».
 * Sull'app vera in JSDOM, due articoli comprati in giorni diversi:
 *  - una riga per OGNI giorno d'acquisto (anche quelli allo stesso prezzo), non per cambio di prezzo;
 *  - il prezzo sta solo sotto l'articolo comprato quel giorno, le altre celle sono vuote;
 *  - la differenza col riferimento usa il suo prezzo di quel giorno o l'ultimo prima, con la data;
 *  - sotto, il grafico con la legenda; clic sul nome = la scheda dell'articolo, come in Articoli.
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

const G = {};
let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const fine = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  for (const g of [30, 25, 20, 10, 5]) G[g] = giorno(g);
  let nf = 0;
  const compra = (g, forn, desc, p, qty) => DATA.acquisti.push({ numero: "C" + (++nf), data: giorno(g), idSdi: "SDI-C-" + nf,
    fornitore: forn, totale: p * qty, righe: [{ prodotto: desc, descrizione: desc, categoria: "Pesce",
      sottocategoria: "Molluschi cefalopodi", unita: "KG", qty, prezzo_unitario: p, totale: p * qty }] });
  /* A: 10 il 30 e il 20 (stesso prezzo: due acquisti, una tappa sola), 12 il 10.  B: 11 il 25, 11,5 il 10 e il 5 */
  compra(30, "MARE ALFA SRL", "TOTANO ALFA", 10, 10);
  compra(20, "MARE ALFA SRL", "TOTANO ALFA", 10, 10);
  compra(10, "MARE ALFA SRL", "TOTANO ALFA", 12, 10);
  compra(25, "MARE BETA SRL", "TOTANO BETA", 11, 10);
  compra(10, "MARE BETA SRL", "TOTANO BETA", 11.5, 10);
  compra(5, "MARE BETA SRL", "TOTANO BETA", 11.5, 10);
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});

const errori = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errori.push(e.message));
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    let disegni = 0;
    w.HTMLCanvasElement.prototype.getContext = function () {
      return new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 })
        : k === "arc" ? () => { disegni++; w.__punti = disegni; } : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    };
    w.Element.prototype.scrollIntoView = noop;
    w.fetch = () => Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
  } });
const w = dom.window;

w.addEventListener("load", () => {
  const D = w.document, M = w.MEDUZA;
  D.querySelector("#per button[data-k='90']").click();
  D.querySelector("#nav button[data-t='alert']").click();
  const inp = () => D.querySelector("[id^='al-cfr-'][id$='-inp']");
  const sug = () => D.querySelector("[id^='al-cfr-'][id$='-sug']");
  const res = () => D.querySelector("[id^='al-cfr-'][id$='-res']");
  const scegli = nome => {
    inp().value = nome; inp().dispatchEvent(new w.Event("input"));
    const el = [...sug().querySelectorAll("[data-i]")].find(e => e.textContent.indexOf(nome) >= 0);
    if (el) el.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true }));
    return !!el;
  };
  ok(scegli("TOTANO ALFA") && scegli("TOTANO BETA"), "si scelgono i due articoli");
  const dIT = d => M.dIT(d);
  const righe = [...res().querySelectorAll("tbody tr")];
  const dateT = righe.map(tr => tr.cells[0].textContent.trim());
  ok(dateT.join("|") === [30, 25, 20, 10, 5].map(g => dIT(G[g])).join("|"),
    "una riga per OGNI giorno d'acquisto, anche quelli allo stesso prezzo: " + dateT.join(", "));
  const riga = g => righe[dateT.indexOf(dIT(G[g]))];
  const cella = (g, i) => riga(g) && riga(g).cells[1 + i];
  ok(cella(25, 0).hasAttribute("data-cfr-vuota") && /11,000/.test(cella(25, 1).textContent),
    "il " + dIT(G[25]) + " è comprato solo il secondo: la cella del primo è vuota, il prezzo sta sotto il secondo");
  ok(/\+1,000.*\+10,0%.*vs rif\. del /.test(cella(25, 1).textContent) && cella(25, 1).textContent.indexOf(dIT(G[30])) >= 0,
    "e la differenza col riferimento usa il suo ultimo prezzo prima, con la data: «" + cella(25, 1).textContent.replace(/\s+/g, " ") + "»");
  ok(/12,000/.test(cella(10, 0).textContent) && /11,500/.test(cella(10, 1).textContent) && !/rif\. del/.test(cella(10, 1).textContent),
    "il " + dIT(G[10]) + " sono comprati tutti e due: due prezzi, e il confronto è di quel giorno");
  ok(/10,000/.test(cella(20, 0).textContent) && cella(20, 1).hasAttribute("data-cfr-vuota"),
    "il " + dIT(G[20]) + " il primo è ricomprato allo stesso prezzo: la riga c'è (prima spariva nella tappa)");
  ok(/▲/.test(cella(10, 0).textContent), "la freccia dice che il primo è salito rispetto al suo acquisto precedente");
  ok(/5 date d'acquisto/.test(res().textContent), "sopra la tabella: quante date d'acquisto e da quando a quando");

  /* il grafico, con la legenda */
  const cv = res().querySelector("canvas");
  ok(!!cv && typeof cv.__ridisegna === "function" && w.__punti >= 6, "sotto la tabella c'è il grafico: un punto per acquisto (" + w.__punti + ")");
  ok(/ANDAMENTO DEI PREZZI/.test(res().textContent) && res().querySelectorAll("a[data-cfr-apri]").length >= 4,
    "titolo del grafico e legenda con i due articoli, cliccabili");

  /* clic sul nome: la scheda dell'articolo, la stessa di Articoli */
  res().querySelector("th a[data-cfr-apri='1']").click();
  const sch = D.getElementById("mdz-scheda-art");
  ok(sch && sch.style.display === "block" && /TOTANO BETA/.test(sch.textContent) && /PREZZO MASSIMO/.test(sch.textContent)
    && /STORICO PREZZI/.test(sch.textContent), "clic sul nome: si apre la scheda dell'articolo, come in Articoli");
  const chiudi = sch && sch.querySelector("button[id$='-close']");
  if (chiudi) chiudi.click();
  ok(sch && sch.style.display === "none", "e si chiude");
  D.querySelector("[id^='al-cfr-'][id$='-tags'] [data-cfr-apri='0']").click();
  ok(sch.style.display === "block" && /TOTANO ALFA/.test(sch.textContent), "anche dalle scelte in alto");

  ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  console.log(ko ? "\nCONFRONTO DATE KO — " + ko + "/" + n : "\nCONFRONTO DATE OK — " + n + " asserzioni");
  process.exit(ko ? 1 : 0);
});
