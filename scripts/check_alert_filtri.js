#!/usr/bin/env node
/* MEDUZA · check_alert_filtri.js — la ricerca in ogni sezione di Alert prezzi (04/10).
 *
 *   python scripts/seed.py && node scripts/check_alert_filtri.js     (dati sintetici, nessun DB)
 *
 * Ogni sezione con un elenco (Variazioni rispetto al prezzo-base, Frutta e verdura, Da verificare)
 * ha un campo unico per prodotto o fornitore e una tendina categoria › sottocategoria fatta solo
 * delle voci presenti. Filtra le righe senza ridisegnare, apre «gli altri prodotti» se una riga
 * che passa sta li', dice quante ne restano, e resta impostata cambiando periodo. Il Confronto a
 * scelta ha la sua tendina di categoria accanto alla ricerca.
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

let FINE = null;
let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const fine = FINE = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  const compra = (g, forn, desc, cat, sub, unita, p, qty) => DATA.acquisti.push({ numero: desc + g, data: giorno(g),
    idSdi: "SDI-" + desc + "-" + g, fornitore: forn, totale: p * qty,
    righe: [{ prodotto: desc, descrizione: desc, categoria: cat, sottocategoria: sub, unita, qty, prezzo_unitario: p, totale: p * qty }] });
  /* 20 serie di frutta e verdura da due fornitori, due acquisti l'una a prezzi diversi */
  for (let i = 1; i <= 10; i++) {
    compra(12, "ORTO NORD SRL", "MELE " + i, "Ortofrutta", "Frutta", "KG", 1, 10);
    compra(2, "ORTO NORD SRL", "MELE " + i, "Ortofrutta", "Frutta", "KG", 1 + i / 10, 10);
    compra(12, "ORTO SUD SRL", "LATTUGA " + i, "Ortofrutta", "Ortaggi da foglia", "KG", 1, 10);
    compra(2, "ORTO SUD SRL", "LATTUGA " + i, "Ortofrutta", "Ortaggi da foglia", "KG", 1 + i / 100, 10);
  }
  /* due serie con prezzo base, e un prezzo anomalo */
  compra(20, "OLEIFICIO PROVA", "OLIO PROVA", "Drogheria", "Grassi e oli", "LT", 8, 5);
  compra(20, "CANTINA PROVA", "VINO PROVA", "Bevande", "Vini e spumanti", "PZ", 5, 6);
  compra(20, "DOLCI SPA", "CREMA PROVA", "Gelateria e dessert", "Semilavorati e decorazioni", "KG", 3, 2);
  const serie = (prodotto, fornitore, unita, extra) => Object.assign({ prodotto, fornitore, unita,
    prezzo_iniziale: 8, prezzo_attuale: 9, data_iniziale: giorno(20), data: giorno(3), forniture: 2, euro_periodo: 85,
    impatto_euro: 5, scostamento_pct: 12.5, severita: "media", sospetto_errore: false, attivo: true,
    storia: [{ d: giorno(20), fino: giorno(10), p: 8, n: 1 }, { d: giorno(3), fino: giorno(3), p: 9, n: 1 }] }, extra || {});
  DATA.alert_prezzi.push(serie("OLIO PROVA", "OLEIFICIO PROVA", "LT"), serie("VINO PROVA", "CANTINA PROVA", "PZ"),
    serie("CREMA PROVA", "DOLCI SPA", "KG", { sospetto_errore: true, scostamento_pct: 320, prezzo_iniziale: 3, prezzo_attuale: 12.6 }));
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
    w.PREZZI_BASE_DB = { "OLIO PROVA|OLEIFICIO PROVA|LT": 8, "VINO PROVA|CANTINA PROVA|PZ": 5 };
    w.fetch = () => Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
  } });
const w = dom.window;

w.addEventListener("load", () => {
  const D = w.document;
  D.querySelector("#per button[data-k='90']").click();
  D.querySelector("#nav button[data-t='alert']").click();
  const barra = id => D.querySelector(".al-filtro[data-filtro='" + id + "']");
  const q = id => barra(id).querySelector("[data-filtro-q]");
  const sel = id => barra(id).querySelector("[data-filtro-cat]");
  const scrivi = (id, v) => { q(id).value = v; q(id).dispatchEvent(new w.Event("input")); };
  const scegli = (id, v) => { sel(id).value = v; sel(id).dispatchEvent(new w.Event("change")); };
  const visibili = id => [...D.getElementById(id).querySelectorAll("[data-fq]")].filter(el => !el.hidden);
  const nomi = id => visibili(id).map(el => el.textContent);

  ok(["al-base", "al-verd", "al-sosp"].every(id => barra(id) && q(id) && sel(id)),
    "ogni sezione con un elenco ha la sua barra: Variazioni rispetto al prezzo-base, Frutta e verdura, Da verificare");
  ok(/Cerca prodotto o fornitore/.test(q("al-verd").placeholder), "un campo unico per prodotto o fornitore");
  const opts = [...sel("al-verd").options].map(o => o.textContent);
  /* le serie sintetiche del seed si aggiungono alle nostre 20: i conti sono relativi al totale */
  const tot = D.getElementById("al-verd").querySelectorAll("[data-fq]").length;
  ok(opts.some(t => new RegExp("Ortofrutta \\(" + tot + "\\)").test(t)) && opts.some(t => /↳ .*Frutta \(\d+\)/.test(t))
    && opts.some(t => /Ortaggi da foglia \(\d+\)/.test(t)) && !opts.some(t => /Drogheria/.test(t)),
    "la tendina offre solo le categorie della sezione, con le sottocategorie: " + opts.slice(0, 4).join(" · "));

  /* Frutta e verdura */
  ok(tot >= 20 && tot > 15, "frutta e verdura: " + tot + " righe cercabili, comprese quelle in «gli altri prodotti»");
  scrivi("al-verd", "orto sud");
  ok(visibili("al-verd").length === 10 && nomi("al-verd").every(t => /LATTUGA/.test(t)) && new RegExp("10 di " + tot).test(barra("al-verd").textContent),
    "cercando il fornitore «orto sud»: le 10 lattughe, «10 di " + tot + "»");
  const altri = D.getElementById("al-verd").querySelector("details.dt");
  ok(altri && altri.open, "una riga che passa sta fra «gli altri prodotti»: il riquadro si apre");
  scrivi("al-verd", "lattugà 7");
  ok(visibili("al-verd").length === 1 && /LATTUGA 7/.test(nomi("al-verd")[0]), "piu' parole, accenti ignorati: «lattugà 7» trova LATTUGA 7");
  scrivi("al-verd", "");
  scrivi("al-verd", "orto nord");
  scegli("al-verd", "s:Ortofrutta|Frutta");
  ok(visibili("al-verd").length === 10 && nomi("al-verd").every(t => /MELE/.test(t)), "fornitore + sottocategoria Frutta: le mele");
  scegli("al-verd", "s:Ortofrutta|Ortaggi da foglia");
  ok(!visibili("al-verd").length, "fornitore + una sottocategoria che lui non vende: nessuna riga");
  scrivi("al-verd", "");
  scegli("al-verd", "c:Ortofrutta");
  ok(visibili("al-verd").length === tot, "categoria Ortofrutta: tutte e " + tot);
  scegli("al-verd", "");
  scrivi("al-verd", "zzz");
  ok(!visibili("al-verd").length && !D.querySelector("#al-verd [data-filtro-vuoto]").hidden && new RegExp("0 di " + tot).test(barra("al-verd").textContent),
    "nessun risultato: lo dice, «0 di " + tot + "»");
  ok(D.activeElement !== null, "(il campo non si ridisegna mentre si scrive)");

  /* la ricerca resta cambiando periodo */
  scrivi("al-verd", "orto nord");
  D.querySelector("#per button[data-k='180']").click();
  ok(q("al-verd").value === "orto nord" && visibili("al-verd").length === 10 && nomi("al-verd").every(t => /MELE/.test(t)),
    "cambiando periodo (Semestre) la ricerca resta impostata e applicata");
  scrivi("al-verd", "");

  /* Variazioni rispetto al prezzo-base: blocchi, non righe */
  scrivi("al-base", "oleificio");
  ok(visibili("al-base").length === 1 && /OLIO PROVA/.test(nomi("al-base")[0]), "prezzo-base: «oleificio» lascia solo il blocco dell'olio");
  scrivi("al-base", "");
  scegli("al-base", "c:Bevande");
  ok(visibili("al-base").length === 1 && /VINO PROVA/.test(nomi("al-base")[0]), "prezzo-base: categoria Bevande, solo il vino");
  scegli("al-base", "");

  /* Da verificare */
  ok([...sel("al-sosp").options].some(o => /Gelateria e dessert/.test(o.textContent)), "da verificare: la tendina ha la categoria del prodotto anomalo");
  scrivi("al-sosp", "dolci");
  ok(visibili("al-sosp").some(el => /CREMA PROVA/.test(el.textContent)) && visibili("al-sosp").every(el => /DOLCI SPA/.test(el.textContent)),
    "da verificare: cercando il fornitore resta la sua riga");
  scrivi("al-sosp", "");

  /* Confronto a scelta: tendina di categoria */
  const cfrSel = D.querySelector("[id^='al-cfr-'][id$='-cat']");
  const cfrInp = D.querySelector("[id^='al-cfr-'][id$='-inp']");
  const sug = D.querySelector("[id^='al-cfr-'][id$='-sug']");
  ok(!!cfrSel && [...cfrSel.options].some(o => /Ortaggi da foglia/.test(o.textContent)), "confronto: c'e' la tendina di categoria accanto alla ricerca");
  cfrSel.value = "s:Ortofrutta|Ortaggi da foglia"; cfrSel.dispatchEvent(new w.Event("change"));
  const voci = [...sug.querySelectorAll("[data-i]")].map(e => e.textContent);
  ok(sug.style.display === "block" && voci.length >= 10 && voci.every(t => /Ortaggi da foglia/.test(t)),
    "confronto: scelta la sottocategoria, la lista mostra i suoi articoli anche senza scrivere (" + voci.length + ")");
  cfrInp.value = "lattuga 3"; cfrInp.dispatchEvent(new w.Event("input"));
  ok([...sug.querySelectorAll("[data-i]")].length === 1, "confronto: categoria e parole insieme");

  /* a schedine (telefono) una riga nascosta resta nascosta */
  ok(/tr\[hidden\][^{]*\{display:none!important\}/.test(D.querySelector("style").textContent),
    "CSS: tr[hidden] vince su tr{display:block} delle schedine");

  ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  console.log(ko ? "\nFILTRI ALERT KO — " + ko + "/" + n : "\nFILTRI ALERT OK — " + n + " asserzioni");
  process.exit(ko ? 1 : 0);
});
