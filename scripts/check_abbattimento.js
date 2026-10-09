#!/usr/bin/env node
/* MEDUZA · check_abbattimento.js — la «Scheda di controllo prodotti abbattuti e stoccati» (D-091, D-105).
 *
 *   node scripts/check_abbattimento.js     (nessun dato: schede inventate qui, API finte)
 *
 * Walter, 09/10: «mai nulla deve essere scritto a penna, al massimo modificabile prima della stampa
 * con un clic». Sulla vista vera di Tracciabilita', in JSDOM:
 *  - solo i preparati abbattuti, in ordine di data, con cio' che il gestionale sa (nome, lotto e lotti
 *    delle materie prime, date e scadenze; FASE 2 barrata per chi non va a -18);
 *  - pezzi, ora di inizio e data e ora di fine partono vuoti e segnati, nessun orario inventato;
 *  - un clic su una cella apre il campo giusto sul posto (testo, data, ora, data e ora); Invio salva;
 *  - con un dato mancante la stampa non parte e lo dice; completo, parte;
 *  - nessuna riga in bianco in fondo; «+ Aggiungi riga» ne aggiunge una da scrivere, che vuota non
 *    si stampa e si toglie col suo ✕;
 *  - quanto scritto resta se si preme «Aggiorna».
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

const schede = [
  { id: 1, nome: "Brodo di pesce", data_prep: "2026-10-05", lotto_interno: "026-05-10, BRODO", conservazione: "-18", abbattimento: true, creato: "a" },
  { id: 2, nome: "Ragù", data_prep: "2026-10-04", lotto_interno: "026-04-10, RAGU", conservazione: "+2", abbattimento: true, creato: "b" },
  { id: 3, nome: "Pane", data_prep: "2026-10-04", lotto_interno: "026-04-10, PANE", conservazione: "amb", abbattimento: false, creato: "c" },
];
const dom = new JSDOM("<!DOCTYPE html><body><section id='s-tracciabilita' class='on'></section></body>",
  { runScripts: "outside-only", pretendToBeVisual: true });
const w = dom.window;
w.fetch = async url => {
  if (/\/api\/preparazioni\?/.test(url)) return { ok: true, status: 200, json: async () => ({ schede, totale: schede.length, per_pagina: 50 }) };
  const id = +(/id=(\d+)/.exec(url) || [])[1];
  return { ok: true, status: 200, json: async () => ({ scheda: Object.assign({ ingredienti: [{ descrizione: "Scorfano", lotto_fornitore: "L123" }] },
    schede.find(s => s.id === id)) }) };
};
w.eval(fs.readFileSync(path.join(ROOT, "src", "views_tracciabilita.js"), "utf8"));
const V = w.VIEWS, D = w.document, sec = D.getElementById("s-tracciabilita");
const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
const attendi = ms => new Promise(f => setTimeout(f, ms));

(async () => {
  const fd = new JSDOM("<!DOCTYPE html><body></body>").window;
  const finta = { document: fd.document, closed: false, stampe: 0, focus() {}, print() { this.stampe++; }, close() {} };
  w.open = () => finta;
  V._trStato = { vistaForm: false, schede, totale: schede.length, caricando: false, errore: null, dal: "", al: "", _rngKey: "all" };
  const r = V.tracciabilita(); sec.innerHTML = r.html; if (r.after) r.after();
  D.getElementById("tr-abbatt").click();
  await attendi(300);
  const d = fd.document;
  const righe = () => [...d.querySelectorAll(".reg tbody tr")];
  const cella = (i, j) => righe()[i] && righe()[i].children[j];
  const tasto = (el, key) => el.dispatchEvent(new fd.KeyboardEvent("keydown", { key, bubbles: true }));
  const scrivi = (i, j, val) => {
    cella(i, j).dispatchEvent(new fd.MouseEvent("click", { bubbles: true }));
    const inp = cella(i, j).querySelector(".ed-inp");
    if (!inp) return null;
    const tipo = inp.type || inp.tagName.toLowerCase();
    inp.value = val; tasto(inp, "Enter");
    return tipo;
  };

  ok(righe().length === 2 && txt(cella(0, 0)) === "Ragù" && txt(cella(1, 0)) === "Brodo di pesce",
    "solo i preparati abbattuti, in ordine di data, e nessuna riga in bianco in fondo (" + righe().length + " righe)");
  ok(/Lotto interno 026-05-10, BRODO/.test(txt(cella(1, 1))) && /Scorfano — lotto L123/.test(txt(cella(1, 1))),
    "identificazione: lotto interno e lotti delle materie prime");
  ok(txt(cella(0, 3)) === "07/10/2026" && txt(cella(0, 4)) === "04/10/2026", "scadenza +3 e data di abbattimento = preparazione");
  ok(txt(cella(0, 7)) === "—" && cella(0, 7).classList.contains("na") && !cella(0, 7).classList.contains("ed"), "+2: FASE 2 barrata e ferma");
  ok(txt(cella(1, 7)) === "05/10/2026" && txt(cella(1, 8)) === "17/10/2026", "-18: surgelamento e scadenza del surgelato +12");
  ok([2, 5, 6].every(j => cella(0, j).classList.contains("manca") && !cella(0, j).textContent.trim()),
    "pezzi, ora di inizio, data e ora di fine: vuoti e segnati, nessun orario inventato");
  ok(/6 dati da scrivere/.test(txt(d.getElementById("ab-stato"))), "lo stato conta i dati da scrivere: «" + txt(d.getElementById("ab-stato")) + "»");

  d.getElementById("ab-stampa").click();
  ok(finta.stampe === 0 && /Mancano 6 dati/.test(txt(d.getElementById("ab-stato"))) && cella(0, 2).classList.contains("segna"),
    "Stampa con dati mancanti: non parte, li conta e li segna in rosso");

  const tipi = [scrivi(0, 2, "12 porzioni"), scrivi(0, 5, "14:30"), scrivi(0, 6, "2026-10-04T16:00")];
  ok(tipi.join(",") === "text,time,datetime-local", "clic sulla cella: il campo giusto (" + tipi.join(", ") + ")");
  ok(txt(cella(0, 2)) === "12 porzioni" && txt(cella(0, 5)) === "14:30" && txt(cella(0, 6)) === "04/10/2026 ore 16:00"
    && !cella(0, 2).classList.contains("manca"), "Invio salva: «12 porzioni», «14:30», «04/10/2026 ore 16:00»");
  ok(scrivi(0, 3, "2026-10-08") === "date" && txt(cella(0, 3)) === "08/10/2026", "anche le date del gestionale si correggono con un clic");
  ok(scrivi(1, 1, "Lotto interno 026-05-10, BRODO\nScorfano — lotto L999") === "textarea" && /lotto L999/.test(txt(cella(1, 1))),
    "l'identificazione si corregge su più righe");

  /* «Aggiorna» non perde quanto scritto */
  d.getElementById("ab-agg").click();
  await attendi(300);
  ok(txt(cella(0, 2)) === "12 porzioni" && txt(cella(0, 3)) === "08/10/2026", "dopo «Aggiorna» quanto scritto resta");

  scrivi(1, 2, "4,5 kg"); scrivi(1, 5, "15:00"); scrivi(1, 6, "2026-10-05T19:00");
  ok(/pronta da stampare/.test(txt(d.getElementById("ab-stato"))), "completa: «pronta da stampare»");

  /* righe aggiunte */
  d.getElementById("ab-riga").click();
  ok(righe().length === 3 && righe()[2].querySelector("[data-del]") && txt(cella(2, 7)) === "—" && !cella(2, 7).classList.contains("manca"),
    "«+ Aggiungi riga»: una riga da scrivere, col suo ✕; la FASE 2 vuota vale «—»");
  d.getElementById("ab-stampa").click();
  ok(finta.stampe === 1 && righe().length === 2, "una riga aggiunta e lasciata vuota non si stampa: si toglie, e la stampa parte");
  d.getElementById("ab-riga").click();
  scrivi(2, 0, "Crema");
  d.getElementById("ab-stampa").click();
  ok(finta.stampe === 1 && /Mancano/.test(txt(d.getElementById("ab-stato"))), "una riga aggiunta a metà blocca la stampa");
  righe()[2].querySelector("[data-del]").dispatchEvent(new fd.MouseEvent("click", { bubbles: true }));
  ok(righe().length === 2, "il ✕ toglie la riga aggiunta");
  d.getElementById("ab-stampa").click();
  ok(finta.stampe === 2, "e si stampa");

  const css = [...d.querySelectorAll("style")].map(s => s.textContent).join("");
  const pr = css.slice(css.lastIndexOf("@media print"));
  ok(/\.reg td\.manca::after\{content:none\}/.test(pr) && /\.del\{display:none\}/.test(pr) && /\.barra\{display:none\}/.test(pr),
    "in stampa niente segni dello schermo: né «clic per scrivere», né ✕, né barra");

  console.log((ko ? "FALLITO" : "OK") + " — " + (n - ko) + "/" + n);
  process.exit(ko ? 1 : 0);
})();
