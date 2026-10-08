#!/usr/bin/env node
/* MEDUZA · check_alert_filtri.js — la ricerca in ogni sezione di Alert prezzi (04/10).
 *
 *   python scripts/seed.py && node scripts/check_alert_filtri.js     (dati sintetici, nessun DB)
 *
 * Ogni sezione con un elenco (Variazioni rispetto al prezzo-base, Prezzi confrontati col benchmark, Tutte le variazioni)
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
    impatto_euro: 5, scostamento_pct: 12.5, severita: "media", attivo: true,
    storia: [{ d: giorno(20), fino: giorno(10), p: 8, n: 1 }, { d: giorno(3), fino: giorno(3), p: 9, n: 1 }] }, extra || {});
  DATA.alert_prezzi.push(serie("OLIO PROVA", "OLEIFICIO PROVA", "LT"), serie("VINO PROVA", "CANTINA PROVA", "PZ"),
    serie("CREMA PROVA", "DOLCI SPA", "KG", { scostamento_pct: 320, severita: "alta", prezzo_iniziale: 3, prezzo_attuale: 12.6 }));
  /* le macro arrivano col payload vero (config/merceologia.json); il seed non le ha, e senza
     macro il benchmark (D-098) non sa che cosa e' merce */
  DATA.merceologia = Object.assign({}, DATA.merceologia || {}, { macro: { mappa: { Ortofrutta: "FOOD",
    Drogheria: "FOOD", "Gelateria e dessert": "FOOD", Bevande: "BEVERAGE" }, ordine: [], non_classificato: "NON CLASSIFICATO" } });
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

  const liv = (id, k) => barra(id).querySelector("select[data-liv='" + k + "']");
  /* le tendine si ridisegnano a ogni scelta: si ricercano ogni volta */
  const scegliLiv = (id, k, v) => { const s = liv(id, k); s.value = v; s.dispatchEvent(new w.Event("change")); };
  const opz = (id, k) => [...liv(id, k).options].map(o => o.textContent);

  ok(["al-base", "al-bench", "al-var"].every(id => barra(id) && q(id)) && !!sel("al-base"),
    "ogni sezione con un elenco ha la sua barra: Variazioni rispetto al prezzo-base, valore più basso, Tutte le variazioni");
  ok(/Cerca prodotto, categoria o fornitore/.test(q("al-bench").placeholder), "un campo unico per prodotto, categoria o fornitore");
  /* D-101: la vista per livelli, in chiaro, nella tabella del valore piu' basso e in Tutte le variazioni */
  ok(["al-bench", "al-var"].every(id => ["macro", "cat", "sub", "grp", "zona"].every(k => liv(id, k)))
    && /MACRO.*CATEGORIA.*SOTTOCATEGORIA.*MICRO-CATEGORIA.*ZONA/.test(barra("al-bench").textContent)
    && /Vista:\s*tutte le macro e le categorie/.test(barra("al-bench").textContent),
    "vista per livelli: macro › categoria › sottocategoria › micro-categoria › zona, «tutte» in chiaro");
  /* le serie sintetiche del seed si aggiungono alle nostre 20: i conti sono relativi al totale */
  const tutteB = [...D.getElementById("al-bench").querySelectorAll("[data-fq]")];
  const tot = tutteB.length, nOrto = tutteB.filter(el => el.dataset.fc === "Ortofrutta").length;
  ok(opz("al-bench", "cat").some(t => t.indexOf("Ortofrutta (" + nOrto + ")") >= 0)
    && opz("al-bench", "sub").some(t => /Frutta \(\d+\)/.test(t)) && opz("al-bench", "macro").some(t => /FOOD \(\d+\)/.test(t))
    && opz("al-bench", "cat").slice(1).every(t => tutteB.some(el => t.indexOf(el.dataset.fc + " (") >= 0)),
    "ogni tendina offre solo le voci della sezione, con quante righe: " + opz("al-bench", "cat").slice(0, 3).join(" · "));

  /* Valore piu' basso: tutti i prodotti (D-098), frutta e verdura compresa. Le righe oltre le prime
     sono nascoste e la ricerca le trova. */
  ok(nOrto >= 20, "valore più basso: " + tot + " righe cercabili, " + nOrto + " di frutta e verdura");
  scrivi("al-bench", "orto sud");
  ok(visibili("al-bench").length === 10 && nomi("al-bench").every(t => /LATTUGA/.test(t)) && new RegExp("10 di " + tot).test(barra("al-bench").textContent),
    "cercando il fornitore «orto sud»: le 10 lattughe, «10 di " + tot + "»");
  scrivi("al-bench", "lattugà 7");
  ok(visibili("al-bench").length === 1 && /LATTUGA 7/.test(nomi("al-bench")[0]), "piu' parole, accenti ignorati: «lattugà 7» trova LATTUGA 7");
  scrivi("al-bench", "");
  scrivi("al-bench", "orto nord");
  scegliLiv("al-bench", "sub", "Frutta");
  ok(visibili("al-bench").length === 10 && nomi("al-bench").every(t => /MELE/.test(t)), "fornitore + sottocategoria Frutta: le mele");
  ok(/Vista:\s*.*Frutta/.test(barra("al-bench").textContent) && /spesa/.test(barra("al-bench").querySelector("[data-vista-som]").textContent),
    "la vista scrive il percorso scelto e la spesa delle righe che mostra: «"
    + barra("al-bench").querySelector("[data-vista-path]").textContent + " " + barra("al-bench").querySelector("[data-vista-som]").textContent + "»");
  scegliLiv("al-bench", "sub", "Ortaggi da foglia");
  ok(!visibili("al-bench").length, "fornitore + una sottocategoria che lui non vende: nessuna riga");
  scrivi("al-bench", "");
  scegliLiv("al-bench", "macro", "FOOD");
  ok(!liv("al-bench", "sub").value && opz("al-bench", "cat").every(t => !/Bevande/.test(t)),
    "scelta la macro FOOD: la sottocategoria si azzera e le categorie sono solo quelle del cibo");
  scegliLiv("al-bench", "cat", "Ortofrutta");
  ok(visibili("al-bench").length === nOrto && opz("al-bench", "sub").slice(1).every(t => /Frutta|Ortaggi/.test(t)),
    "FOOD › Ortofrutta: tutte e " + nOrto + ", e le sottocategorie sono solo le sue");
  /* cambiando periodo la vista resta */
  D.querySelector("#per button[data-k='180']").click();
  ok(liv("al-bench", "macro").value === "FOOD" && liv("al-bench", "cat").value === "Ortofrutta"
    && visibili("al-bench").every(el => el.dataset.fc === "Ortofrutta"), "cambiando periodo (Semestre) la vista resta impostata e applicata");
  barra("al-bench").querySelector("[data-vista-reset]").click();
  ok(!liv("al-bench", "macro").value && !liv("al-bench", "cat").value && /tutte le macro/.test(barra("al-bench").textContent),
    "«✕ Tutto» torna a tutte le macro e le categorie");
  D.querySelector("#per button[data-k='90']").click();
  scrivi("al-bench", "zzz");
  const totB = D.getElementById("al-bench").querySelectorAll("[data-fq]").length;
  ok(!visibili("al-bench").length && !D.querySelector("#al-bench [data-filtro-vuoto]").hidden && new RegExp("0 di " + totB).test(barra("al-bench").textContent),
    "nessun risultato: lo dice, «0 di " + totB + "»");
  ok(D.activeElement !== null, "(il campo non si ridisegna mentre si scrive)");

  /* la ricerca resta cambiando periodo */
  scrivi("al-bench", "orto nord");
  D.querySelector("#per button[data-k='180']").click();
  ok(q("al-bench").value === "orto nord" && visibili("al-bench").length === 10 && nomi("al-bench").every(t => /MELE/.test(t)),
    "cambiando periodo (Semestre) la ricerca resta impostata e applicata");
  scrivi("al-bench", "");

  /* Variazioni rispetto al prezzo-base: blocchi, non righe. D-101: ci sono i benchmark scritti a
     mano anche su prodotti comprati una volta sola e sempre allo stesso prezzo (olio, vino). */
  scrivi("al-base", "oleificio");
  ok(visibili("al-base").length === 1 && /OLIO PROVA/.test(nomi("al-base")[0]), "prezzo-base: «oleificio» lascia solo il blocco dell'olio");
  scrivi("al-base", "");
  scegli("al-base", "c:Bevande");
  ok(visibili("al-base").length === 1 && /VINO PROVA/.test(nomi("al-base")[0]), "prezzo-base: categoria Bevande, solo il vino");
  scegli("al-base", "");

  /* Tutte le variazioni (D-100): anche il +320% e' una riga come le altre, e si cerca per categoria */
  ok(opz("al-var", "cat").some(t => /Gelateria e dessert/.test(t)), "tutte le variazioni: la vista ha la categoria del +320%");
  scrivi("al-var", "dolci");
  ok(visibili("al-var").some(el => /CREMA PROVA/.test(el.textContent)) && visibili("al-var").every(el => /DOLCI SPA/.test(el.textContent)),
    "tutte le variazioni: cercando il fornitore resta la sua riga");
  scrivi("al-var", "gelateria");
  ok(visibili("al-var").length >= 1 && visibili("al-var").every(el => el.dataset.fc === "Gelateria e dessert"),
    "tutte le variazioni: si cerca anche scrivendo la categoria («gelateria»)");
  scrivi("al-var", "");
  ok(!D.getElementById("al-sosp") && !/Prezzi anomali/.test(D.getElementById("s-alert").textContent),
    "niente piu' «Da verificare» ne' «Prezzi anomali»: nessun limite del 150%");

  /* Ricerca unica in cima: la stessa parola in ogni sezione, si aprono quelle che trovano */
  const gq = D.getElementById("al-cerca");
  ok(!!gq && /prodotto, categoria o fornitore/.test(gq.placeholder), "in cima c'e' la ricerca unica di Alert prezzi");
  gq.value = "oleificio"; gq.dispatchEvent(new w.Event("input"));
  ok(q("al-base").value === "oleificio" && q("al-var").value === "oleificio" && q("al-bench").value === "oleificio",
    "la parola arriva nella barra di ogni sezione");
  ok(visibili("al-var").length === 1 && /OLIO PROVA/.test(nomi("al-var")[0]) && D.getElementById("al-var").open
    && D.getElementById("al-base").open, "le sezioni che trovano qualcosa si aprono, con le sole righe giuste");
  ok(/\d+ righe? in \d+ sezion/.test(D.getElementById("al-cerca-n").textContent), "e dice quante righe in quante sezioni: «"
    + D.getElementById("al-cerca-n").textContent + "»");
  D.querySelector("#per button[data-k='180']").click();
  ok(D.getElementById("al-cerca").value === "oleificio" && visibili("al-var").length === 1, "cambiando periodo la ricerca unica resta");
  const gq2 = D.getElementById("al-cerca");
  gq2.value = ""; gq2.dispatchEvent(new w.Event("input"));
  ok(q("al-var").value === "" && D.getElementById("al-cerca-n").textContent === "", "svuotata, si svuotano tutte");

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
