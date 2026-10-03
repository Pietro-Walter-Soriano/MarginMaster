#!/usr/bin/env node
/* MEDUZA · check_confronto.js — «Confronto prezzi tra prodotti a scelta» (Alert prezzi, 03/10).
 *
 *   python scripts/seed.py && node scripts/check_confronto.js     (dati sintetici, nessun DB)
 *
 * Le tre richieste del cliente, provate sull'app vera in JSDOM:
 *  1. cambiando periodo la scelta resta;
 *  2. la ricerca offre solo gli articoli acquistati nel periodo, e una scelta senza acquisti nel
 *     periodo nuovo resta visibile, segnata;
 *  3. nella ricerca escono TUTTI gli articoli della scheda Articoli (anche quelli comprati una
 *     volta sola o sempre allo stesso prezzo), senza tagli a 40.
 * In piu': le righe dell'albero in Articoli hanno la classe che le separa (03/10).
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
/* 450 articoli in piu', comprati una volta sola l'ultimo giorno dal FORNITORE DI PROVA, tutti
   allo stesso prezzo: con l'elenco di prima (alert_prezzi, max 40) non ne sarebbe uscito nessuno. */
const N_PROVA = 450;
let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const fine = DATA.meta.periodo.a;
  const righe = Array.from({ length: N_PROVA }, (_, i) => ({ prodotto: "ARTICOLO PROVA " + String(i + 1).padStart(3, "0"),
    descrizione: "ARTICOLO PROVA " + (i + 1), categoria: "Drogheria", sottocategoria: "Snack e frutta secca",
    unita: "PZ", qty: 1, prezzo_unitario: 2, totale: 2 }));
  DATA.acquisti.push({ numero: "PROVA", data: fine, idSdi: "SDI-PROVA", fornitore: "FORNITORE DI PROVA",
    righe, totale: 2 * N_PROVA });
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
      k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
  } });
const w = dom.window;

w.addEventListener("load", () => {
  const D = w.document, M = w.MEDUZA;
  const vai = t => D.querySelector("#nav button[data-t='" + t + "']").click();
  const per = k => D.querySelector("#per button[data-k='" + k + "']").click();
  const q = () => D.querySelector("[id^='al-cfr-'][id$='-inp']");
  const scrivi = (el, v) => { el.value = v; el.dispatchEvent(new w.Event("input")); };
  const sug = () => D.querySelector("[id^='al-cfr-'][id$='-sug']");
  const tags = () => D.querySelector("[id^='al-cfr-'][id$='-tags']");
  const res = () => D.querySelector("[id^='al-cfr-'][id$='-res']");
  const scegli = i => {
    const el = sug().querySelectorAll("[data-i]")[i];
    el.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true }));
    return el;
  };
  /* tutte le voci della lista, scorrendo fino in fondo */
  const tutteLeVoci = () => {
    const s = sug();
    for (let g = 0; g < 200; g++) {
      const prima = s.querySelectorAll("[data-i]").length;
      Object.defineProperty(s, "scrollTop", { configurable: true, writable: true, value: 1e9 });
      Object.defineProperty(s, "scrollHeight", { configurable: true, writable: true, value: 1e9 });
      s.dispatchEvent(new w.Event("scroll"));
      if (s.querySelectorAll("[data-i]").length === prima) break;
    }
    return [...s.querySelectorAll("[data-i]")];
  };

  /* --- 3. ricerca: tutti gli articoli del periodo --- */
  per("90"); vai("alert");
  ok(!!q(), "Alert prezzi: c'e' la barra di ricerca del confronto");
  const r90 = M.righeIn(M.range(0));
  const attesi = new Set(r90.filter(r => r.prodotto || r.descrizione)
    .map(r => String(r.prodotto || r.descrizione).toUpperCase() + "|" + (r.fornitore || "") + "|" + M.umNorm(r.unita)));
  /* una lettera che compare in quasi tutto: la lista non deve fermarsi a 40 */
  scrivi(q(), "a");
  const conA = new Set([...r90].filter(r => /a/i.test(String(r.prodotto || r.descrizione) + " " + r.fornitore + " " + (r.categoria || "") + " " + (r.sottocategoria || "")))
    .map(r => String(r.prodotto || r.descrizione).toUpperCase() + "|" + (r.fornitore || "") + "|" + M.umNorm(r.unita)));
  const voci = tutteLeVoci();
  ok(voci.length === conA.size, "cercando «a» escono tutti i " + conA.size + " articoli del trimestre che la contengono ("
    + voci.length + ")");
  scrivi(q(), "prova");
  const primaPagina = sug().querySelectorAll("[data-i]").length;
  const prova = tutteLeVoci();
  ok(primaPagina < N_PROVA && prova.length === N_PROVA
    && new Set(prova.map(el => el.querySelector("div").textContent)).size === N_PROVA,
    "450 articoli comprati una volta sola, tutti allo stesso prezzo: escono TUTTI, scorrendo la lista ("
    + primaPagina + " subito, " + prova.length + " in fondo)");
  ok(/450 articoli nel periodo scelto/.test(sug().textContent), "la lista dichiara quanti sono (450)");

  /* un articolo comprato UNA volta sola nel periodo deve esserci */
  const conta = new Map();
  for (const r of r90) { const k = String(r.prodotto || r.descrizione); conta.set(k, (conta.get(k) || 0) + 1); }
  const unico = [...conta].find(([, c]) => c === 1);
  if (unico) {
    scrivi(q(), unico[0]);
    ok([...sug().querySelectorAll("[data-i]")].some(el => el.textContent.includes(unico[0])),
      "un articolo comprato una volta sola esce nella ricerca («" + unico[0].slice(0, 30) + "»)");
  } else ok(true, "(nessun articolo con un solo acquisto nel trimestre sintetico)");
  /* accenti e piu' parole */
  /* il primo articolo scelto NON e' comprato l'ultimo giorno: serve alla prova del periodo stretto */
  const ultimo = new Set(r90.filter(r => r.data === M.LIMITI.a).map(r => String(r.prodotto || r.descrizione).toUpperCase()));
  const a0 = r90.find(r => r.prodotto && r.fornitore && r.prodotto.split(" ").length >= 2 && !ultimo.has(r.prodotto.toUpperCase()));
  scrivi(q(), a0.prodotto.split(" ")[0].toLowerCase() + " " + a0.fornitore.split(" ")[0].toLowerCase());
  ok([...sug().querySelectorAll("[data-i]")].some(el => el.textContent.includes(a0.prodotto) && el.textContent.includes(a0.fornitore)),
    "due parole (nome + fornitore) trovano l'articolo");

  /* --- 1. la scelta resta cambiando periodo --- */
  scrivi(q(), a0.prodotto);
  scegli(0);
  const primo = tags().textContent;
  ok(tags().querySelectorAll("button[data-ri]").length === 1 && res().querySelector("table"),
    "con UNA scelta si vede gia' la sua serie (la prima scelta non resta nascosta)");
  scrivi(q(), "articolo prova 001"); scegli(0);
  ok(tags().querySelectorAll("button[data-ri]").length === 2 && res().querySelectorAll("thead th").length === 3,
    "due scelte: tabella con data + due colonne");
  per("365");
  ok(tags().querySelectorAll("button[data-ri]").length === 2 && tags().textContent.includes(primo.replace("✕", "").slice(0, 10)),
    "cambiando periodo (Trimestre → 12 mesi) la scelta resta");
  M.setCustom({ from: M.LIMITI.a, to: M.LIMITI.a }); w.MEDUZA_RENDER();
  const dentro = new Set(M.righeIn(M.range(0)).map(r => String(r.prodotto || r.descrizione).toUpperCase()));
  ok(tags().querySelectorAll("button[data-ri]").length === 2, "anche con un solo giorno a calendario la scelta resta");
  const tg = [...tags().children];
  ok(/nessun acquisto nel periodo/.test(tg[0].textContent) && tg[0].textContent.includes(a0.prodotto)
    && !/nessun acquisto nel periodo/.test(tg[1].textContent),
    "nel giorno scelto la prima scelta non ha acquisti: resta, segnata «nessun acquisto nel periodo»; la seconda no");
  ok(/nessun acquisto nel periodo/.test(res().querySelector("thead").textContent) && res().querySelectorAll("tbody tr").length >= 1,
    "la tabella resta, con la colonna della prima scelta dichiarata vuota");

  /* --- 2. nel periodo stretto la ricerca offre solo cio' che c'e' --- */
  scrivi(q(), "a");
  const offerti = tutteLeVoci().map(el => el.querySelector("div").textContent.replace(/^✓ /, "").toUpperCase());
  ok(offerti.length > 0 && offerti.every(p => dentro.has(p)),
    "periodo di un giorno: la ricerca offre solo articoli comprati quel giorno (" + offerti.length + ")");
  M.setCustom(null); per("90");
  D.querySelector("[id^='al-cfr-'][id$='-reset']").click();
  ok(!tags().querySelectorAll("button[data-ri]").length && !res().innerHTML, "Svuota toglie tutte le scelte");

  /* --- righe dell'albero in Articoli --- */
  vai("referenze");
  const mt = D.querySelectorAll("section.on summary.mt");
  ok(mt.length > 0 && [...mt].every(s => s.querySelector(".mt-l")),
    "Articoli: ogni riga dell'albero ha la classe che la separa e il filo fra voce e importo (" + mt.length + ")");

  ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  console.log(ko ? "\nCONFRONTO KO — " + ko + "/" + n : "\nCONFRONTO OK — " + n + " asserzioni");
  process.exit(ko ? 1 : 0);
});
