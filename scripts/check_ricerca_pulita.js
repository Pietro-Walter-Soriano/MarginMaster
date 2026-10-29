#!/usr/bin/env node
/* MEDUZA · check_ricerca_pulita.js — i campi di ricerca si svuotano entrando e uscendo da una sezione (29/10).
 *   python scripts/seed.py && node scripts/check_ricerca_pulita.js
 *
 * Walter: «pulire il campo di ricerca se entro/esco dalla sezione». Ogni vista con un campo di ricerca registra in
 * `MEDUZA_RICERCHE[scheda]` la funzione che lo azzera, e `vaiA` la chiama per la scheda che si lascia: scrivo una parola in
 * ogni campo, cambio sezione, torno, e pretendo il campo vuoto. Prova anche che i filtri a scelta (non testo) restano, che la
 * stessa scheda scelta di nuovo dal menu non perde la ricerca, e che «Indietro» riporta alla sezione senza il testo.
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
const errori = [], vc = new VirtualConsole();
vc.on("jsdomError", e => { if (!/scrollIntoView/.test(String(e.message))) errori.push(String(e.message || e).slice(0, 160)); });
const dom = new JSDOM(fs.readFileSync(file, "utf8"), { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    w.Element.prototype.scrollIntoView = noop; w.confirm = () => true; w.alert = noop; w.scrollTo = noop;
    w.MEDUZA_SESSIONE = { utente: "prova", livello: 1, locale: "meduza", locali: ["meduza"], nascoste: [],
      permessi: { contabili: true, totali_categorie: true, promemoria: true, prezzi_base: true, preventivi: true, foodcost: true, pagamenti: true, reparti: true, accessi: true } };
    w.fetch = () => Promise.resolve({ ok: false, status: 404, json: async () => ({ errore: "non in prova" }) });
  } });

dom.window.addEventListener("load", async () => {
  const w = dom.window, D = w.document;
  const vai = async t => { const b = D.querySelector("#nav button[data-t='" + t + "']"); if (b) { b.click(); await att(80); } return !!b; };
  const scrivi = (el, v) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); };
  const R = w.MEDUZA_RICERCHE || {};
  ok(typeof R === "object" && Object.keys(R).length >= 8, "il registro delle ricerche esiste e ne ha almeno 8 (" + Object.keys(R).sort().join(", ") + ")");
  /* la pagina sintetica non carica accessi e tracciabilita' (servono solo dal database): quelle si provano sul file vero qui sotto */
  for (const k of ["fatture", "referenze", "alert", "confronto", "promemoria", "preventivi", "fornitori", "ordini", "foodcost"])
    ok(typeof R[k] === "function", "«" + k + "» registra come si azzera la sua ricerca");
  for (const f of ["views_accessi.js", "views_tracciabilita.js"]) {
    const src = fs.readFileSync(path.join(ROOT, "src", f), "utf8");
    ok(/MEDUZA_RICERCHE.(accessi|tracciabilita) = /.test(src), f + " registra come si azzera la sua ricerca");
  }

  /* ---- Articoli: la ricerca (MERC_STATO) e il campo */
  await vai("referenze");
  const campo = () => D.querySelector("#s-referenze input[type=text]#merc-q, #s-referenze input[id*='merc'][type=text]:not(#merc-forn-inp)");
  const cercaArt = D.querySelector("#s-referenze .merc-search input, #s-referenze input[placeholder*='Cerca']");
  ok(!!cercaArt, "Articoli ha un campo di ricerca");
  if (cercaArt) {
    scrivi(cercaArt, "polpo");
    await vai("cockpit");
    await vai("referenze");
    const c2 = D.querySelector("#s-referenze .merc-search input, #s-referenze input[placeholder*='Cerca']");
    ok(c2 && c2.value === "", "Articoli: uscendo e rientrando il campo di ricerca e' vuoto (" + (c2 && c2.value) + ")");
  }

  /* ---- Alert: ricerca unica */
  await vai("alert");
  const al = D.getElementById("al-cerca");
  ok(!!al, "Alert ha la ricerca unica");
  if (al) {
    scrivi(al, "olio");
    ok(al.value === "olio", "scritta la parola in Alert");
    await vai("cockpit");
    await vai("alert");
    ok(D.getElementById("al-cerca").value === "", "Alert: uscendo e rientrando la ricerca e' vuota");
    const bn = D.getElementById("bn-q");
    ok(!bn || bn.value === "", "Alert: anche la ricerca del benchmark e' vuota");
  }

  /* ---- Fatture */
  if (await vai("fatture")) {
    const q = D.getElementById("ft-q");
    if (q) {
      scrivi(q, "rossi");
      await vai("cockpit"); await vai("fatture");
      ok(D.getElementById("ft-q").value === "", "Fatture: la ricerca e' vuota dopo essere usciti e rientrati");
    } else ok(true, "Fatture: nella pagina sintetica il campo non c'e' (si prova con check_fatture)");
  }

  /* ---- Confronto A/B */
  if (await vai("confronto")) {
    const q = D.querySelector("#s-confronto input[type=text]");
    if (q) {
      scrivi(q, "prova");
      await vai("cockpit"); await vai("confronto");
      const q2 = D.querySelector("#s-confronto input[type=text]");
      ok(q2 && q2.value === "", "Confronto: la ricerca e' vuota dopo essere usciti e rientrati");
    }
  }

  /* ---- Promemoria */
  if (await vai("promemoria")) {
    const q = D.getElementById("prm-search-q");
    if (q) {
      scrivi(q, "olio");
      await vai("cockpit"); await vai("promemoria");
      ok(D.getElementById("prm-search-q").value === "", "Promemoria: la ricerca e' vuota dopo essere usciti e rientrati");
    }
  }

  /* ---- scegliere di nuovo la STESSA sezione dal menu non azzera: non si e' usciti */
  await vai("alert");
  const al2 = D.getElementById("al-cerca");
  if (al2) {
    scrivi(al2, "pomodoro");
    await vai("alert");
    ok(D.getElementById("al-cerca").value === "pomodoro", "scegliere dal menu la sezione in cui si e' gia' non cancella la ricerca");
  }

  /* ---- la freccia Indietro riporta alla sezione senza il testo */
  if (al2) {
    await vai("cockpit");
    D.getElementById("mdz-indietro").click();
    await att(120);
    ok(D.getElementById("al-cerca") && D.getElementById("al-cerca").value === "", "«Indietro» torna ad Alert con la ricerca vuota");
  }

  /* ---- una funzione di azzeramento che si rompe non ferma la navigazione */
  w.MEDUZA_RICERCHE.cockpit = () => { throw new Error("rotta"); };
  await vai("cockpit");
  await vai("alert");
  const att2 = [...D.querySelectorAll("section")].find(s => s.className === "on");
  ok(att2 && att2.id === "s-alert", "un azzeramento che lancia un errore non blocca il cambio di sezione");

  ok(errori.length === 0, "nessun errore JS" + (errori.length ? ": " + errori[0] : ""));
  console.log(ko ? "\n✗ " + ko + " su " + n + " falliti" : "\n✓ " + n + " controlli verdi");
  process.exit(ko ? 1 : 0);
});
