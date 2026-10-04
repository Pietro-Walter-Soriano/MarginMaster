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
 * Seconda richiesta (03/10): la prima scelta e' il riferimento; le differenze si colorano (rosso = costa
 * di piu', verde = di meno) solo nella stessa unita', e un'unita' diversa e' un avviso rosso; ricerca e
 * scelte stanno in una barra fissa in alto, e nella lista le scelte fatte vengono per prime.
 * Albero di Articoli: niente puntini, colori alterni sulle righe che si vedono (anche dopo un'apertura).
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
  /* lo stesso ARTICOLO PROVA 001 da altri due fornitori: uno a pezzi e piu' caro, uno a chili */
  const r1 = (unita, totale) => [{ prodotto: "ARTICOLO PROVA 001", descrizione: "ARTICOLO PROVA 1", categoria: "Drogheria",
    sottocategoria: "Snack e frutta secca", unita, qty: 1, prezzo_unitario: totale, totale }];
  DATA.acquisti.push({ numero: "PROVA2", data: fine, idSdi: "SDI-PROVA2", fornitore: "ALTRO FORNITORE DI PROVA",
    righe: r1("PZ", 2.5), totale: 2.5 });
  DATA.acquisti.push({ numero: "PROVA3", data: fine, idSdi: "SDI-PROVA3", fornitore: "TERZO FORNITORE DI PROVA",
    righe: r1("KG", 3), totale: 3 });
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
      k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
  } });
const w = dom.window;

w.addEventListener("load", async () => {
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
  ok(primaPagina < N_PROVA && prova.length === N_PROVA + 2
    && new Set(prova.map(el => el.querySelector("div").textContent)).size === N_PROVA,
    "450 articoli comprati una volta sola, tutti allo stesso prezzo (+2 dello 001 da altri fornitori): escono TUTTI, scorrendo la lista ("
    + primaPagina + " subito, " + prova.length + " in fondo)");
  ok(/452 articoli nel periodo scelto/.test(sug().textContent), "la lista dichiara quanti sono (452)");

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

  /* --- riferimento, stessa unita', colori, unita' diverse, scelte fisse in alto --- */
  const scegliDa = (cerca, fornitore, um) => {
    scrivi(q(), cerca);
    const el = [...sug().querySelectorAll("[data-i]")].find(e => e.querySelectorAll("div")[1].textContent
      .replace(/^già nel confronto · /, "").startsWith(fornitore + " · €/" + um));
    if (!el) return false;
    el.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true }));
    return true;
  };
  ok(scegliDa("articolo prova 001", "FORNITORE DI PROVA", "PZ") && scegliDa("articolo prova 001", "ALTRO FORNITORE DI PROVA", "PZ"),
    "scelti lo stesso articolo da due fornitori, entrambi a pezzi");
  const top = D.querySelector("[id^='al-cfr-'][id$='-top']");
  ok(top && top.style.position === "sticky" && top.contains(tags()) && top.contains(q()),
    "ricerca e scelte stanno in una barra fissa in alto (sticky)");
  ok(/riferimento/.test(tags().children[0].textContent), "la prima scelta e' segnata come riferimento");
  const c2 = [...res().querySelectorAll("tbody td")].filter(td => /vs rif\./.test(td.textContent));
  ok(c2.length >= 1 && c2.every(td => /\+0,500 € \(\+25,0%\) vs rif\./.test(td.textContent) && td.querySelector(".dn")
      && /rgba\(220, ?53, ?53/.test(td.getAttribute("style") || "")),
    "stessa unita': +0,500 € (+25,0%) contro il riferimento, in rosso (" + (c2[0] ? c2[0].textContent : "nessuna cella") + ")");
  ok(/Prezzo medio nel periodo/.test(res().querySelector("tfoot").textContent)
      && /\+0,500 €/.test(res().querySelector("tfoot").textContent), "in fondo il prezzo medio, anche lui contro il riferimento");
  ok(!res().querySelector(".gapb"), "con la stessa unita' nessun avviso");
  ok(scegliDa("articolo prova 001", "TERZO FORNITORE DI PROVA", "KG"), "aggiunto lo stesso articolo a chili");
  const avviso = res().querySelector(".gapb");
  ok(avviso && /Unità diverse/.test(avviso.textContent) && /€\/KG/.test(avviso.textContent) && /€\/PZ/.test(avviso.textContent),
    "unita' diversa: avviso rosso che la differenza non si calcola");
  const ths = res().querySelectorAll("thead th");
  ok(/var\(--bad\)/.test(ths[3].getAttribute("style") || "") && /unità diversa dal riferimento/.test(ths[3].textContent),
    "la colonna a chili e' in rosso, dichiarata «unità diversa dal riferimento»");
  ok([...res().querySelectorAll("tbody tr")].every(tr => !/vs rif/.test(tr.children[3].textContent)),
    "nella colonna a chili nessuna differenza col riferimento");
  ok(/⚠/.test(tags().children[2].textContent), "anche la scelta a chili ha il ⚠");
  scrivi(q(), "articolo prova");
  const primi = [...sug().querySelectorAll("[data-i]")].slice(0, 3).map(e => e.textContent);
  ok(primi.every(t => /^✓ /.test(t) && /già nel confronto/.test(t)), "nella lista le scelte gia' fatte stanno in cima, segnate");
  D.querySelector("[id^='al-cfr-'][id$='-reset']").click();

  /* --- righe dell'albero in Articoli: colori alterni sulle righe visibili --- */
  vai("referenze");
  const sec = D.querySelector("section.on");
  const mt = [...sec.querySelectorAll("summary.mt")];
  ok(mt.length > 0 && !sec.querySelector(".mt-l"), "Articoli: righe dell'albero senza puntini (" + mt.length + ")");
  const visibili = () => mt.filter(s => {
    for (let p = s.parentElement.parentElement; p && p !== sec; p = p.parentElement)
      if (p.tagName === "DETAILS" && !p.open) return false;
    return true;
  });
  const alterne = () => visibili().every((s, i) => s.classList.contains("z1") === (i % 2 === 1));
  ok(alterne(), "righe chiuse: colori alterni sulle macro visibili");
  const macro = sec.querySelector("summary.mt-m").parentElement;
  macro.open = true;
  const cat = macro.querySelector("summary.mt-c").parentElement;
  cat.open = true;
  macro.dispatchEvent(new w.Event("toggle"));
  /* il ricalcolo e' rimandato di un giro (setTimeout 0): si aspetta che arrivi, fino a 1 s */
  for (let i = 0; i < 50 && !(visibili().length > 4 && alterne()); i++) await new Promise(r => setTimeout(r, 20));
  const stato = visibili().map(x => (x.classList.contains("z1") ? "1" : "0")).join("");
  ok(visibili().length > 4 && alterne(), "aperta una macro e una categoria: i colori si ricalcolano e restano alterni ("
    + visibili().length + " righe visibili: " + stato + ")");

  ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  console.log(ko ? "\nCONFRONTO KO — " + ko + "/" + n : "\nCONFRONTO OK — " + n + " asserzioni");
  process.exit(ko ? 1 : 0);
});
