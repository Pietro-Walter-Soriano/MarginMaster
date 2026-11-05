#!/usr/bin/env node
/* MEDUZA · check_barra.js — la barra del periodo ferma in alto (D-124).
 *
 *   python scripts/seed.py && node scripts/check_barra.js
 *
 * Walter, 13/10: «fissa la riga della scelta del periodo sempre in alto, in ogni vista e sezione, in
 * modo intelligente e senza che occupi troppo spazio, anche lato mobile». Qui: la barra sta fuori dalla
 * testata (uno sticky dentro la testata se ne andrebbe con lei) e si chiama `mdz-barra` (la misura su
 * cui si allineano intestazioni e titoli fermi); la riga del telefono dice il periodo scelto, si apre
 * col tocco, si richiude dopo un periodo, «Applica», Invio, ✕ o un tocco fuori, e NON dopo una data sola;
 * ferma in alto prende `fisso`; resta la stessa in tutte le sezioni. L'aspetto si guarda in Chrome.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const attendi = ms => new Promise(f => setTimeout(f, ms));

(async () => {
  const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
  if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); process.exit(1); }
  const errori = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errori.push(e.message));
  let alto = 300;                                   // dove sta la barra rispetto alla finestra
  const dom = new JSDOM(fs.readFileSync(file, "utf8"), { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true,
    virtualConsole: vc, beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
        k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.fetch = () => Promise.resolve({ ok: true, status: 200, json: async () => ({ pronto: true, distinte: [] }) });
      const gbcr = w.HTMLElement.prototype.getBoundingClientRect;
      w.HTMLElement.prototype.getBoundingClientRect = function () {
        if (this.id === "mdz-barra") return { top: alto, bottom: alto + 44, left: 0, right: 1000, width: 1000, height: 44 };
        return gbcr.call(this);
      };
    } });
  const w = dom.window;
  await new Promise(f => w.addEventListener("load", f));
  const D = w.document, M = w.MEDUZA, $ = s => D.querySelector(s);
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const barra = $("#mdz-barra");

  ok(barra && !barra.closest("header") && barra.classList.contains("perbar") && barra.querySelector("#per") && barra.querySelector("#cal"),
    "la barra del periodo sta fuori dalla testata, si chiama mdz-barra, e contiene preset e calendario");
  const r = M.range(0), p = M.PERIODI.find(x => x.k === M.getPer());
  ok(txt($("#per-sint-t")) === p.lab + " · " + M.dIT(r.from) + " → " + M.dIT(r.to), "la riga del telefono dice il periodo: «" + txt($("#per-sint-t")) + "»");
  $("#per-sint").click();
  ok(barra.classList.contains("aperto") && $("#per-sint").getAttribute("aria-expanded") === "true", "un tocco la apre");
  const altro = M.PERIODI.find(x => x.k !== M.getPer());
  $("#per button[data-k='" + altro.k + "']").click();
  await attendi(20);
  ok(!barra.classList.contains("aperto") && txt($("#per-sint-t")).indexOf(altro.lab + " · ") === 0, "scelto «" + altro.lab + "»: si richiude e lo dice");
  $("#per-sint").click();
  const da = $("#d-da"), a = $("#d-a");
  da.value = M.LIMITI.a.slice(0, 8) + "01"; a.value = M.LIMITI.a;
  da.dispatchEvent(new w.Event("change", { bubbles: true }));
  await attendi(20);
  ok(barra.classList.contains("aperto") && /^dal /.test(txt($("#per-sint-t"))), "una data scelta dal calendario applica ma non richiude: si sceglie ancora l'altra");
  $("#d-go").click();
  await attendi(20);
  ok(!barra.classList.contains("aperto") && txt($("#per-sint-t")) === "dal " + M.dIT(da.value) + " al " + M.dIT(a.value), "«Applica» richiude: «dal … al …»");
  $("#per-sint").click();
  $("#d-clr").click();
  await attendi(20);
  ok(!barra.classList.contains("aperto") && !/^dal /.test(txt($("#per-sint-t"))), "✕ torna ai preset e richiude");
  $("#per-sint").click();
  D.querySelector("#pagina").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  ok(!barra.classList.contains("aperto"), "un tocco fuori la richiude");
  /* ferma in alto: piu' stretta */
  ok(!barra.classList.contains("fisso"), "in cima alla pagina non e' «fisso»");
  alto = 0;
  Object.defineProperty(w, "scrollY", { configurable: true, value: 600 });
  w.dispatchEvent(new w.Event("scroll"));
  await attendi(50);
  ok(barra.classList.contains("fisso"), "scorrendo, quando tocca la cima, diventa «fisso» (si stringe)");
  alto = 300;
  Object.defineProperty(w, "scrollY", { configurable: true, value: 0 });
  w.dispatchEvent(new w.Event("scroll"));
  await attendi(50);
  ok(!barra.classList.contains("fisso"), "tornando su, si riallarga");
  /* la stessa in ogni sezione */
  const tabs = [...D.querySelectorAll("#nav button[data-t]")].slice(0, 6);
  let sempre = true;
  for (const b of tabs) { b.click(); await attendi(10); if (D.getElementById("mdz-barra") !== barra || !txt($("#per-sint-t"))) sempre = false; }
  ok(sempre, "la barra resta la stessa cambiando sezione (" + tabs.length + " sezioni)");
  /* D-160: niente sfarfallio a inizio pagina. La barra ha la stessa altezza ferma e non ferma (se cambiasse, scorrendo si
     sposterebbe tutto cio' che sta sotto e con lui lo scorrimento: un anello), `fisso` cambia solo l'ombra, e --mdz-barra
     e' la sua ALTEZZA, non la sua posizione. Il titolo «Acquisti per merceologia» non e' piu' fermo. */
  const css = fs.readFileSync(path.join(__dirname, "..", "src", "cruscotto.html"), "utf8");
  const regola = sel => { const i = css.indexOf(sel + "{"); return i < 0 ? "" : css.slice(i, css.indexOf("}", i)); };
  ok(!/padding/.test(regola(".perbar.fisso")), "da ferma la barra non cambia padding (la sua altezza e' una sola)");
  ok(!/\.perbar\.fisso (\.seg button|\.cal)/.test(css), "da ferma non si stringono nemmeno bottoni e campi: sono gia' stretti");
  ok(!/transition:padding/.test(regola(".perbar")), "la barra non anima l'altezza");
  ok(!/position:sticky/.test(regola(".sez>.sez-h")), "il titolo «Acquisti per merceologia…» non e' fermo");
  const v1 = fs.readFileSync(path.join(__dirname, "..", "src", "views1.js"), "utf8");
  ok(/const barra = b \? b\.offsetHeight : 0;/.test(v1), "--mdz-barra e' l'altezza della barra, non la sua posizione");
  /* 05/11: l'aggancio senza salti. Misurato in Chrome pixel per pixel: all'aggancio la barra passava da 100 a 56 px e la pagina si accorciava di 44px di colpo
     (il contenuto saltava, soprattutto scorrendo piano). Ora l'altezza persa si restituisce come margine e --mdz-barra si aggiorna nello stesso fotogramma. */
  const v2 = fs.readFileSync(path.join(__dirname, "..", "src", "views2.js"), "utf8");
  ok(/--perbar-comp/.test(regola(".perbar.fisso") + css.slice(css.indexOf(".perbar.fisso{"), css.indexOf(".perbar.fisso{") + 600)) && /margin-bottom:calc\(18px \+ var\(--perbar-comp,0px\)\)/.test(css),
    "da ferma la barra restituisce come margine l'altezza persa (la pagina non cambia altezza all'aggancio)");
  ok(/barra\.style\.setProperty\("--perbar-comp"/.test(v2) && /V\._aggiornaFissi\(\)/.test(v2) && /V\._aggiornaFissi = aggiorna/.test(v1),
    "all'aggancio --mdz-barra e gli elementi fermi si riallineano nello stesso fotogramma, non al colpo di scorrimento dopo");
  const soglie = /SOGLIA_ON = (\d+), SOGLIA_OFF = (\d+)/.exec(v2);
  ok(soglie && +soglie[2] > +soglie[1] && +soglie[1] <= 4, "il cambio avviene all'aggancio con una soglia di ritorno piu' alta (non rimbalza fra due stati)");
  ok(/\.perbar \.seg,\.perbar \.cal,\.perbar \.tema\{backdrop-filter:none/.test(css), "la barra non ha il vetro sfocato (e' gia' opaca): meno lavoro a ogni fotogramma di scorrimento");
  ok(!errori.length, "nessun errore JavaScript" + (errori.length ? ": " + errori.join(" | ") : ""));
  console.log("\n" + (n - ko) + "/" + n + (ko ? " — " + ko + " FALLITI" : " ok"));
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
