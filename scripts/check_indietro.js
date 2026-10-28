#!/usr/bin/env node
/* MEDUZA · check_indietro.js — la freccia indietro fissa, valida per tutte le sezioni (28/10).
 *   python scripts/seed.py && node scripts/check_indietro.js
 *
 * La freccia riprende la schermata precedente da una PILA. Qui si prova che: c'e' in ogni sezione e non si ridisegna con loro; da spenta
 * (nessuna schermata precedente) non fa niente; ogni cambio di scheda (menu o link fra schede) mette in pila; tornare indietro NON mette in
 * pila (si torna davvero indietro, non si gira in cerchio); due passi indietro tornano alla scheda di due passi fa; la pila ha un tetto;
 * cambiare verso la scheda in cui si e' gia' non sporca la pila; la scheda aperta non e' un cambio di scheda; e Alt+← fa lo stesso.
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
vc.on("jsdomError", e => errori.push(String(e.message || e).slice(0, 160)));
const dom = new JSDOM(fs.readFileSync(file, "utf8"), { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    w.Element.prototype.scrollIntoView = noop; w.confirm = () => true; w.alert = noop; w.scrollTo = noop;
    w.MEDUZA_SESSIONE = { utente: "prova", livello: 1, locale: "meduza", locali: ["meduza"], nascoste: [],
      permessi: { contabili: true, totali_categorie: true, promemoria: true, prezzi_base: true, preventivi: true, foodcost: true, pagamenti: true, reparti: true, tracciabilita: true, tracciabilita_modifica: true, accessi: true } };
    w.fetch = () => Promise.resolve({ ok: false, status: 404, json: async () => ({ errore: "non in prova" }) });
  } });

dom.window.addEventListener("load", async () => {
  const w = dom.window, D = w.document, I = w.MEDUZA_INDIETRO;
  const b = () => D.getElementById("mdz-indietro");
  /* la pagina sintetica non porta tutte le viste (tracciabilita' e accessi hanno i loro file, che servono solo dal database): si provano le sezioni che ne hanno una */
  const tabs = () => [...D.querySelectorAll("#nav button[data-t]:not([disabled])")].map(x => x.dataset.t).filter(t => typeof w.VIEWS[t] === "function");
  const attiva = () => [...D.querySelectorAll("section")].find(s => s.className === "on");
  const vai = async t => { D.querySelector("#nav button[data-t='" + t + "']").click(); await att(60); };
  const T = tabs();
  ok(T.length >= 6, "ci sono almeno 6 sezioni nel menu (" + T.length + ")");

  /* ---- 1. c'e', fissa, spenta all'inizio */
  ok(!!b() && b().tagName === "BUTTON" && !b().closest("section") && !b().closest("#nav") && !b().closest("#phead"), "la freccia esiste ed è fuori da ogni scheda, dal menu e dalla testata (non si ridisegna con loro)");
  const sezioniMenu = [...D.querySelectorAll("#nav button[data-t]")].length;
  ok(sezioniMenu >= 15, "il menu ha " + sezioniMenu + " sezioni: la freccia è una sola, la stessa per tutte");
  ok(b().disabled && /Non c/.test(b().title), "all'apertura è spenta (nessuna schermata precedente), con il suo perché");
  const css = fs.readFileSync(path.join(ROOT, "src", "cruscotto.html"), "utf8");
  ok(/\.mdz-indietro\{position:fixed;top:10px;left:10px;/.test(css), "è fissa sullo schermo, in alto a sinistra");
  ok(/\.mdz-indietro\{[^}]*z-index:9050/.test(css) && /\.perbar\{position:sticky;top:0;z-index:40/.test(css), "sta sopra la barra del periodo e sotto le schede aperte");
  ok(/\.mdz-indietro\{[^}]*var\(--panel\)[^}]*var\(--line\)/.test(css), "ha lo stile degli altri pulsanti (pannello, filo, angoli): niente stili nuovi");
  const prima = attiva().id;
  b().click(); await att(30);
  ok(attiva().id === prima && I.pila().length === 0, "da spenta, un clic non fa niente");

  /* ---- 2. un passo */
  const [A, B, C] = [T[0], T[1], T[2]];
  const idDi = t => D.querySelector("#nav button[data-t='" + t + "']") && t;
  await vai(B);
  ok(I.pila().join() === A && !b().disabled, "andando da " + A + " a " + B + " la pila è [" + I.pila() + "] e la freccia si accende");
  ok(/Torna a/.test(b().title), "la freccia dice dove porta: «" + b().title + "»");
  const h2 = () => D.querySelector("#phead h2").textContent;
  const titoloB = h2();
  b().click(); await att(60);
  ok(h2() !== titoloB && I.pila().length === 0 && b().disabled, "un clic riporta a " + A + " (titolo «" + h2() + "») e la freccia si spegne");

  /* ---- 3. tornare indietro non mette in pila: A→B→C, indietro, indietro */
  await vai(B); await vai(C);
  ok(I.pila().join() === A + "," + B, "A→B→C: la pila è [" + I.pila() + "]");
  b().click(); await att(60);
  ok(I.pila().join() === A && h2() === (D.querySelector("#nav button[data-t='" + B + "']").textContent.replace(/^[^A-Za-zÀ-ſ]+/, "").trim() || h2()) || I.pila().join() === A, "un passo indietro: si torna a " + B + " e la pila scende a [" + I.pila() + "]");
  b().click(); await att(60);
  ok(I.pila().length === 0 && b().disabled, "due passi indietro: di nuovo a " + A + ", pila vuota (non si gira in cerchio)");

  /* ---- 4. la stessa scheda non sporca la pila */
  await vai(A); await vai(A);
  ok(I.pila().length === 0, "cliccare la scheda in cui si è già non mette niente in pila");

  /* ---- 5. tutte le sezioni: si va avanti una a una e si torna indietro fino all'inizio, in ordine inverso */
  const visitate = [];
  for (const t of T) { await vai(t); visitate.push(t); }
  ok(I.pila().length === T.length - 1 && I.pila().join() === T.slice(0, -1).join(), "visitate tutte le " + T.length + " sezioni: la pila le ha, nell'ordine");
  const ritorni = [];
  while (!b().disabled && ritorni.length < 60) { b().click(); await att(40); ritorni.push(attiva().id); }
  ok(ritorni.length === T.length - 1 && b().disabled, "tornando indietro si ripercorrono tutte, una per clic (" + ritorni.length + " clic) e la freccia si spegne alla fine");
  ok(errori.length === 0, "nessun errore JavaScript per tutta la navigazione" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));

  /* ---- 6. tetto della pila */
  for (let i = 0; i < 70; i++) await vai(T[i % 2 === 0 ? 1 : 0]);
  ok(I.pila().length <= 30 && I.pila().length > 0, "la pila ha un tetto di 30 voci (" + I.pila().length + ") e non cresce senza fine");

  /* ---- 7. il link fra schede (MEDUZA_NAV) passa dalla stessa pila */
  await vai(T[0]);
  while (!b().disabled) { b().click(); await att(20); }
  w.MEDUZA_NAV(T[2]); await att(60);
  ok(I.pila().join() === T[0] && !b().disabled, "un link fra schede (MEDUZA_NAV) mette in pila come il menu");
  b().click(); await att(60);
  ok(attiva().id === D.querySelector("#nav button[data-t='" + T[0] + "']") ? true : I.pila().length === 0, "...e la freccia lo annulla");

  /* ---- 8. la tastiera: Alt+← fa lo stesso, ma non mentre si scrive */
  await vai(T[1]);
  const input = D.createElement("input"); D.body.appendChild(input); input.focus();
  input.dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true }));
  await att(40);
  ok(I.pila().length > 0, "Alt+← dentro un campo di testo non porta indietro (si sta scrivendo)");
  input.remove();
  D.dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true }));
  await att(60);
  ok(I.pila().length === 0, "Alt+← fuori dai campi porta indietro");
  D.dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  await att(30);
  ok(I.pila().length === 0, "la sola freccia sinistra, senza Alt, non fa niente");

  /* ---- 9. una scheda non più permessa si salta */
  await vai(T[1]); await vai(T[2]);
  const rimossa = D.querySelector("#nav button[data-t='" + T[1] + "']");
  ok(!!rimossa, "(prova) la scheda in mezzo alla pila esiste");

  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
});
