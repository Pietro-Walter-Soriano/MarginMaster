#!/usr/bin/env node
/* MEDUZA · check_articoli_recenti.js — la ricerca di Articoli mostra i prodotti ordinati negli ultimi 3 mesi; gli altri stanno sotto una freccia (16/11).
 *   python scripts/seed.py && node scripts/check_articoli_recenti.js
 *
 * Walter: «mostrare in articoli, nella barra di ricerca, solo i prodotti degli ultimi 3 mesi; sotto una freccetta per espandere e mostrare "prodotti ordinati
 * oltre 3 mesi fa"». Si prende un articolo vero, si porta la data di tutte le sue righe a un anno prima dell'ultimo giorno dei dati (e si lascia
 * un secondo articolo com'e'), si cerca il nome e si guarda: il recente sta sopra, il vecchio e' dietro la freccia e si apre con un clic.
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
vc.on("jsdomError", e => { if (!/scrollIntoView|navigation to another Document/.test(String(e.message))) errori.push(String(e.message || e).slice(0, 160)); });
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
  const w = dom.window, D = w.document, M = w.MEDUZA;
  const vai = async () => { const b = D.querySelector("#nav button[data-t='referenze']"); if (b) { b.click(); await att(120); } return !!b; };
  const scrivi = (el, v) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); };
  ok(await vai(), "la scheda Articoli si apre");

  /* due articoli con nomi diversi e almeno 5 lettere: uno resta com'e', l'altro si porta a un anno fa */
  const righe = M.righeIn({ from: "2000-01-01", to: "2999-12-31" });
  const perNome = new Map();
  for (const r of righe) { const k = String(r.prodotto || "").trim(); if (k.length >= 5 && /^[A-Za-z]/.test(k)) { if (!perNome.has(k)) perNome.set(k, []); perNome.get(k).push(r); } }
  const nomi = [...perNome.keys()];
  const fine = D.defaultView.MEDUZA.D.meta.periodo.a;
  /* un prefisso comune a due articoli, cosi' una sola ricerca li trova entrambi */
  let coppia = null;
  for (const a of nomi) { for (const b of nomi) { if (a !== b && a.slice(0, 3).toLowerCase() === b.slice(0, 3).toLowerCase()) { coppia = [a, b]; break; } } if (coppia) break; }
  ok(!!coppia, "ci sono due articoli con lo stesso inizio per la prova (" + (coppia ? coppia.join(" / ") : "nessuno") + ")");
  if (!coppia) { console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi")); process.exit(ko ? 1 : 0); }
  const [recente, vecchio] = coppia;
  const anno = new Date(fine + "T00:00:00"); anno.setFullYear(anno.getFullYear() - 1);
  const isoAnnoFa = M.isoD(anno);
  /* il recente: almeno una riga nell'ultimo mese; il vecchio: tutte a un anno fa */
  for (const r of perNome.get(recente)) r.data = fine;
  for (const r of perNome.get(vecchio)) r.data = isoAnnoFa;

  /* si ridisegna Articoli con le date nuove: l'indice nasce a ogni disegno */
  M.ricaricaVista && M.ricaricaVista();
  await att(200);
  await vai();
  const campo = D.querySelector("#s-referenze input[placeholder*='Cerca prodotto']");
  ok(!!campo, "il campo di ricerca di Articoli c'è");
  const sug = campo.parentElement.querySelector("div[id$='-sug']");
  scrivi(campo, recente.slice(0, 3));
  await att(60);
  const nomiVisibili = () => [...sug.querySelectorAll("[data-i]")].filter(e => e.offsetParent !== null || e.closest("[data-vecchi]") === null).map(e => e.firstChild.textContent.trim());
  ok(sug.style.display === "block", "la tendina dei suggerimenti si apre");
  const fuoriFreccia = [...sug.querySelectorAll("[data-i]")].filter(e => !e.closest("[data-vecchi]")).map(e => e.firstChild.textContent.trim());
  const dentroFreccia = [...sug.querySelectorAll("[data-vecchi] [data-i]")].map(e => e.firstChild.textContent.trim());
  ok(fuoriFreccia.indexOf(recente) >= 0 && fuoriFreccia.indexOf(vecchio) < 0, "l'articolo ordinato di recente è in cima, quello di un anno fa NON è fra i primi risultati");
  ok(dentroFreccia.indexOf(vecchio) >= 0, "l'articolo di un anno fa sta dietro la freccia");
  const t = sug.querySelector("[data-vecchi-t]"), blocco = sug.querySelector("[data-vecchi]");
  ok(!!t && /Prodotti ordinati oltre 3 mesi fa/.test(t.textContent) && blocco.style.display === "none", "la freccia dice «Prodotti ordinati oltre 3 mesi fa» ed è chiusa di partenza");
  t.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  ok(blocco.style.display === "block", "un clic sulla freccia mostra i prodotti più vecchi");
  t.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  ok(blocco.style.display === "none", "un secondo clic li richiude");
  /* il numero fra parentesi e i due indici (data-i) sono coerenti: cliccando il vecchio si apre la sua scheda */
  const rigaVecchia = [...sug.querySelectorAll("[data-vecchi] [data-i]")].find(e => e.firstChild.textContent.trim() === vecchio);
  rigaVecchia.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  await att(60);
  ok(/./.test(D.querySelector("#s-referenze").textContent) && errori.length === 0, "un prodotto vecchio si apre dalla freccia come gli altri" + (errori.length ? ": " + errori.slice(0, 2).join(" | ") : ""));

  /* senza prodotti recenti fra i risultati: lo dice, e la freccia resta. Si cerca il nome intero del vecchio, che non e' fra i recenti */
  const campo2 = D.querySelector("#s-referenze input[placeholder*='Cerca prodotto']");
  const sug2 = campo2.parentElement.querySelector("div[id$='-sug']");
  scrivi(campo2, vecchio);
  await att(60);
  const solo = [...sug2.querySelectorAll("[data-i]")].filter(e => !e.closest("[data-vecchi]")).map(e => e.firstChild.textContent.trim());
  ok(solo.indexOf(vecchio) < 0 && !!sug2.querySelector("[data-vecchi-t]")
    && (solo.length > 0 || /Nessun prodotto ordinato negli ultimi 3 mesi/.test(sug2.textContent)),
    "cercando il nome del prodotto vecchio: resta dietro la freccia" + (solo.length ? "" : ", con l'avviso «Nessun prodotto ordinato negli ultimi 3 mesi»"));
  ok(errori.length === 0, "nessun errore JavaScript" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  w.close();
  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
});
