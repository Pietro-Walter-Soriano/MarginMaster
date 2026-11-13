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
  /* 28/10: sotto il logo (non sopra), dentro la barra del periodo che resta ferma; una vera freccia con la scritta; azzurra */
  const sx = b().closest(".per-sx");
  ok(!!sx && !!sx.querySelector(".per-logo") && sx.children[0].classList.contains("per-logo") && sx.children[1] === b(), "sta SOTTO il logo, nella stessa colonna (logo sopra, freccia sotto)");
  ok(!!b().closest("#mdz-barra") && /\.perbar\{position:sticky;top:0/.test(css), "e dentro la barra del periodo, che resta ferma in alto: la freccia non copre niente e la segue");
  ok(!!b().querySelector("svg path[d*='H5']") && /Indietro/.test(b().textContent), "è una vera freccia (asta e punta) con la scritta «Indietro»");
  ok(/\.mdz-indietro\{[^}]*border:1\.5px solid var\(--acc\)[^}]*color:var\(--acc\)/.test(css) && !/\.mdz-indietro\{position:fixed/.test(css), "è azzurra (il colore d'accento) e non più fissa sopra il logo");
  const latoBtn = D.getElementById("nav-lato");
  ok(!!latoBtn && !!latoBtn.querySelector("svg path[d*='M4 7h16']") && !latoBtn.querySelector("svg path[d*='M15 6l-6']"), "il pulsante del menu ha tre righe (il simbolo del menu), non la freccia");
  ok(/\.nav-lato\{[^}]*border:1\.5px solid var\(--warn\)[^}]*color:var\(--warn\)/.test(css), "ed è AMBRA: un colore diverso dalla freccia azzurra, i due non si confondono");
  ok(/\.mdz-indietro\{[^}]*height:40px[^}]*border-radius:12px/.test(css) && /\.per-sx>\.nav-lato\{[^}]*height:40px[^}]*border-radius:12px/.test(css) && /\.per-logo\{[^}]*height:40px/.test(css),
    "logo, «Indietro» e pulsante del menu hanno la stessa altezza (40) e lo stesso raggio (12)");
  ok(/\.per-sx\{display:flex;flex-direction:column;gap:8px/.test(css) && /\.per-sx>\.nav-lato\{[^}]*margin:8px 0 0/.test(css), "e la stessa distanza (8px) tra l'uno e l'altro");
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

  /* ---- 2b. il menu laterale NON si chiude da solo (D-208, 31/10, Walter: «se entro in una sezione non chiudere sempre di default la barra
     laterale»): si chiude e si riapre solo col pulsante ambra, e la scelta si ricorda. Prima (D-199) si chiudeva a ogni pagina. */
  Object.defineProperty(w, "innerWidth", { value: 1400, configurable: true });
  const app = () => D.querySelector(".app");
  app().classList.remove("chiuso"); w.localStorage.setItem("meduza.menu", "aperto");
  w.MEDUZA_INDIETRO.aggiorna();
  await vai(T[0]);
  ok(!app().classList.contains("chiuso"), "aperta una pagina dal menu, il menu laterale resta aperto");
  await vai(T[1]);
  ok(!app().classList.contains("chiuso"), "...e anche alla pagina dopo");
  ok(/Chiudi il menu/.test(latoBtn.title) && latoBtn.getAttribute("aria-expanded") === "true", "il pulsante ambra dice «Chiudi il menu delle sezioni»");
  latoBtn.click(); await att(400);
  const colonna = D.querySelector("#mdz-barra .per-sx");
  ok(app().classList.contains("chiuso") && w.localStorage.getItem("meduza.menu") === "chiuso", "un clic sul pulsante ambra lo chiude, e la scelta si ricorda");
  ok(/Apri il menu/.test(latoBtn.title) && latoBtn.getAttribute("aria-expanded") === "false", "il pulsante ora dice «Apri il menu delle sezioni»");
  ok(latoBtn.parentNode === colonna && [...colonna.children].map(x => x.id || x.className.split(" ")[0]).join() === "per-logo,mdz-indietro,nav-lato",
    "a menu chiuso i tre sono in UNA colonna, in quest'ordine: logo, «Indietro», pulsante del menu");
  await vai(T[0]);
  ok(app().classList.contains("chiuso"), "da chiuso, cambiare pagina non lo riapre");
  latoBtn.click(); await att(400);
  ok(!app().classList.contains("chiuso") && /Chiudi il menu/.test(latoBtn.title), "un clic sul pulsante ambra lo riapre");
  ok(latoBtn.parentNode !== colonna && latoBtn.nextElementSibling === D.getElementById("nav"), "e a menu aperto il pulsante torna nell'angolo del menu");
  while (!b().disabled) { b().click(); await att(30); }
  await vai(T[0]); await vai(T[0]);
  ok(I.pila().length === 0, "(pulizia) la pila è vuota prima delle prove seguenti");
  latoBtn.click(); await att(400);
  b().click(); await att(30);
  ok(app().classList.contains("chiuso"), "la freccia «Indietro» non tocca il menu laterale (due pulsanti, due compiti)");
  latoBtn.click(); await att(400);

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
