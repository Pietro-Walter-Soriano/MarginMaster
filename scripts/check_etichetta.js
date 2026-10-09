#!/usr/bin/env node
/* MEDUZA · check_etichetta.js — l'etichetta del preparato, con data e ora di decongelamento (09/10).
 *
 *   node scripts/check_etichetta.js     (nessun dato: schede inventate qui, API finte)
 *
 * Il cliente, 09/10: «sulla scheda di decongelamento dare la possibilita' di inserire dal software la
 * data/orario dove non viene messa in automatico». Sulla vista vera di Tracciabilita', in JSDOM:
 *  - -18: la barra dell'etichetta ha «Data e ora decongelamento», vuota; vuota, sull'etichetta resta la
 *    riga da scrivere a penna;
 *  - scritta (o col pulsante «Adesso») l'etichetta stampa «gg/mm/aaaa ore hh:mm» al posto della riga;
 *    svuotata torna la riga;
 *  - +2: nessun campo di decongelamento e nessuna riga.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

const schede = [
  { id: 1, nome: "Brodo di pesce", data_prep: "2026-10-05", lotto_interno: "026-05-10, BRODO", conservazione: "-18", abbattimento: true },
  { id: 2, nome: "Insalata di mare", data_prep: "2026-10-05", lotto_interno: "026-05-10, INS", conservazione: "+2", abbattimento: false },
];
const dom = new JSDOM("<!DOCTYPE html><body><section id='s-tracciabilita' class='on'></section></body>",
  { runScripts: "outside-only", pretendToBeVisual: true });
const w = dom.window;
w.fetch = async url => {
  if (/\/api\/preparazioni\?/.test(url)) return { ok: true, status: 200, json: async () => ({ schede, totale: schede.length, per_pagina: 50 }) };
  const id = +(/id=(\d+)/.exec(url) || [])[1];
  return { ok: true, status: 200, json: async () => ({ scheda: Object.assign({ ingredienti: [], allergeni: [] }, schede.find(s => s.id === id)) }) };
};
w.eval(fs.readFileSync(path.join(ROOT, "src", "views_tracciabilita.js"), "utf8"));
const V = w.VIEWS, D = w.document, sec = D.getElementById("s-tracciabilita");

/* l'etichetta si scrive in una finestra nuova: qui un documento a parte */
function apri(id) {
  const fd = new JSDOM("<!DOCTYPE html><body></body>").window;
  const finta = { document: fd.document, closed: false, focus() {}, print() {}, close() {} };
  w.open = () => finta;
  V._trStato = { vistaForm: false, schede, totale: schede.length, caricando: false, errore: null, dal: "", al: "", _rngKey: "all" };
  const r = V.tracciabilita(); sec.innerHTML = r.html; if (r.after) r.after();
  sec.querySelector("[data-tr-etichetta='" + id + "']").click();
  return new Promise(f => setTimeout(() => f(fd), 200));
}
const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";

(async () => {
  const fd = await apri(1), d = fd.document;
  const inp = d.getElementById("in-dec"), v = d.getElementById("v-dec");
  ok(inp && inp.type === "datetime-local" && inp.value === "" && /Data e ora decongelamento/.test(txt(inp.parentElement)),
    "-18: nella barra c'è «Data e ora decongelamento», vuota");
  ok(inp && inp.min === "2026-10-05T00:00", "non prima della preparazione (min " + (inp && inp.min) + ")");
  ok(v && v.innerHTML === "" && !v.classList.contains("pieno") && /Data e ora decongelamento:/.test(txt(v.parentElement)),
    "vuota: sull'etichetta resta la riga da compilare a penna");
  inp.value = "2026-10-09T14:30"; inp.dispatchEvent(new fd.Event("input"));
  ok(txt(v) === "09/10/2026 ore 14:30" && v.classList.contains("pieno"), "scritta: l'etichetta stampa «09/10/2026 ore 14:30» (" + txt(v) + ")");
  inp.value = ""; inp.dispatchEvent(new fd.Event("input"));
  ok(txt(v) === "" && !v.classList.contains("pieno"), "svuotata: torna la riga a penna");
  d.getElementById("b-dec-ora").click();
  const now = new Date(), hh = String(now.getHours()).padStart(2, "0");
  ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(inp.value) && new RegExp("ore " + hh + ":\\d{2}$").test(txt(v)),
    "«Adesso» scrive data e ora di adesso (" + inp.value + " → " + txt(v) + ")");
  ok(/Data e ora di decongelamento vuote/.test(txt(d.querySelector(".nota"))), "la nota della barra spiega che vuota resta la riga a mano");

  const fd2 = await apri(2), d2 = fd2.document;
  ok(!d2.getElementById("in-dec") && !d2.getElementById("v-dec") && !/decongel/i.test(txt(d2.getElementById("et"))),
    "+2: nessun campo e nessuna riga di decongelamento");

  console.log((ko ? "FALLITO" : "OK") + " — " + (n - ko) + "/" + n);
  process.exit(ko ? 1 : 0);
})();
