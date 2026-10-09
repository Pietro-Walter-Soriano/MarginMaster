#!/usr/bin/env node
/* MEDUZA · check_etichetta.js — l'etichetta del preparato: niente da scrivere a penna (09/10).
 *
 *   node scripts/check_etichetta.js     (nessun dato: schede inventate qui, API finte)
 *
 * Walter, 09/10: «mai nulla deve essere scritto a penna, al massimo modificabile prima della stampa
 * con un clic sull'etichetta incriminata». Sulla vista vera di Tracciabilita', in JSDOM:
 *  - -18: «Data e ora decongelamento» nella barra e sull'etichetta; vuota, la riga non si stampa
 *    (nessuna riga da compilare a mano); scritta, «Decongelato il: gg/mm/aaaa ore hh:mm»;
 *  - un clic su una data dell'etichetta la apre in un campo sul posto: Invio salva (e la barra la
 *    segue), Esc annulla;
 *  - senza scadenza la stampa non parte e dice cosa manca; scritta, parte;
 *  - +2: nessun decongelamento.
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

/* l'etichetta si scrive in una finestra nuova: qui un documento a parte, con le stampe contate */
function apri(id) {
  const fd = new JSDOM("<!DOCTYPE html><body></body>").window;
  const finta = { document: fd.document, closed: false, stampe: 0, focus() {}, print() { this.stampe++; }, close() {} };
  w.open = () => finta;
  V._trStato = { vistaForm: false, schede, totale: schede.length, caricando: false, errore: null, dal: "", al: "", _rngKey: "all" };
  const r = V.tracciabilita(); sec.innerHTML = r.html; if (r.after) r.after();
  sec.querySelector("[data-tr-etichetta='" + id + "']").click();
  return new Promise(f => setTimeout(() => f({ fd, finta }), 200));
}
const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
const tasto = (fd, el, key) => el.dispatchEvent(new fd.KeyboardEvent("keydown", { key, bubbles: true }));

(async () => {
  const { fd, finta } = await apri(1), d = fd.document;
  const inp = d.getElementById("in-dec"), v = d.getElementById("v-dec"), dec = d.getElementById("dec");
  const css = [...d.querySelectorAll("style")].map(s => s.textContent).join("");
  ok(inp && inp.type === "datetime-local" && inp.value === "" && /Data e ora decongelamento/.test(txt(inp.parentElement)),
    "-18: nella barra c'è «Data e ora decongelamento», vuota");
  ok(dec && dec.classList.contains("vuota") && css.indexOf(".dec.vuota{display:none}") > css.lastIndexOf("@media print"),
    "vuota: la riga del decongelamento non si stampa");
  ok(!d.querySelector(".vuoto") && !/height:7mm;border-bottom/.test(css), "sull'etichetta non c'è nessuna riga da compilare a penna");
  inp.value = "2026-10-09T14:30"; inp.dispatchEvent(new fd.Event("input"));
  ok(txt(dec) === "Decongelato il: 09/10/2026 ore 14:30" && !dec.classList.contains("vuota"),
    "scritta nella barra: «" + txt(dec) + "», e si stampa");

  /* clic sull'etichetta */
  v.dispatchEvent(new fd.MouseEvent("click", { bubbles: true }));
  const ed = v.querySelector("input.ed-inp");
  ok(ed && ed.type === "datetime-local" && ed.value === "2026-10-09T14:30", "clic sulla data dell'etichetta: si apre il campo sul posto, col valore");
  ed.value = "2026-10-10T08:15"; tasto(fd, ed, "Enter");
  ok(txt(dec) === "Decongelato il: 10/10/2026 ore 08:15" && inp.value === "2026-10-10T08:15", "Invio salva, e la barra segue");
  const vs = d.getElementById("v-scad"), scad0 = txt(vs);
  vs.dispatchEvent(new fd.MouseEvent("click", { bubbles: true }));
  const es = vs.querySelector("input.ed-inp");
  ok(es && es.type === "date", "clic sulla scadenza: campo data");
  es.value = "2026-12-31"; tasto(fd, es, "Escape");
  ok(txt(vs) === scad0 && d.getElementById("in-scad").value !== "2026-12-31", "Esc annulla (" + scad0 + ")");

  /* senza scadenza non si stampa */
  vs.dispatchEvent(new fd.MouseEvent("click", { bubbles: true }));
  const es2 = vs.querySelector("input.ed-inp"); es2.value = ""; tasto(fd, es2, "Enter");
  ok(/manca: clic per scriverla/.test(txt(vs)), "scadenza tolta: a schermo dice che manca");
  d.getElementById("b-stampa").click();
  ok(finta.stampe === 0 && !d.getElementById("manca").hidden && /Manca la data di scadenza/.test(txt(d.getElementById("manca"))),
    "Stampa non parte e dice cosa manca: «" + txt(d.getElementById("manca")) + "»");
  vs.dispatchEvent(new fd.MouseEvent("click", { bubbles: true }));
  const es3 = vs.querySelector("input.ed-inp"); es3.value = "2026-10-17"; tasto(fd, es3, "Enter");
  ok(d.getElementById("manca").hidden && txt(vs) === "17/10/2026", "scritta la scadenza, l'avviso sparisce");
  d.getElementById("b-stampa").click();
  ok(finta.stampe === 1, "e la stampa parte");
  d.getElementById("b-dec-ora").click();
  const hh = String(new Date().getHours()).padStart(2, "0");
  ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(inp.value) && new RegExp("ore " + hh + ":\\d{2}$").test(txt(v)),
    "«Adesso» scrive data e ora di adesso (" + txt(v) + ")");

  const { fd: fd2 } = await apri(2), d2 = fd2.document;
  ok(!d2.getElementById("in-dec") && !d2.getElementById("dec") && !/decongel/i.test(txt(d2.getElementById("et"))),
    "+2: nessun campo e nessuna riga di decongelamento");

  console.log((ko ? "FALLITO" : "OK") + " — " + (n - ko) + "/" + n);
  process.exit(ko ? 1 : 0);
})();
