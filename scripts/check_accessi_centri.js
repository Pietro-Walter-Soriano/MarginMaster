#!/usr/bin/env node
/* MEDUZA · check_accessi_centri.js — la cella «Locali e centri di costo» di Accessi (ridisegnata il 14/11).
 *
 *   python scripts/seed.py && node scripts/check_accessi_centri.js
 *
 * Un riquadro per locale: la casella «può entrare», sotto i centri di QUEL locale come pulsanti. Si prova il caso di Walter («A usa la cucina del Tuka e la sala del
 * Meduza») e le regole: nessuna scelta = tutti i centri di quel locale; locale spento = i suoi centri fermi; il livello 1 vede «tutti i centri»; un locale solo = niente casella
 * del locale; e che un clic sui centri mandi a /api/accessi gli id giusti, di tutti i locali insieme.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");
const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const attendi = ms => new Promise(f => setTimeout(f, ms));
const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); process.exit(1); }

const CENTRI = [
  { id: 1, nome: "Pizzeria", emoji: "🍕", locale: "tuka", locale_nome: "Tuka — Bisceglie" }, { id: 2, nome: "Cucina", emoji: "🍳", locale: "tuka", locale_nome: "Tuka — Bisceglie" },
  { id: 3, nome: "Bar", emoji: "🍹", locale: "tuka", locale_nome: "Tuka — Bisceglie" },
  { id: 11, nome: "Sala", emoji: "", locale: "meduza", locale_nome: "Meduza" }, { id: 12, nome: "Braceria", emoji: "🔥", locale: "meduza", locale_nome: "Meduza" },
];
const LOCALI = [{ id: "tuka", nome: "Tuka — Bisceglie" }, { id: "meduza", nome: "Meduza" }];
const utenti = () => [
  { username: "walter", nome: "Walter", livello: 1, attivo: true, personali: {}, locali: ["tuka", "meduza"], centri: [] },
  { username: "anna", nome: "Anna", livello: 2, attivo: true, personali: {}, locali: ["tuka", "meduza"], centri: [2, 11] },
  { username: "bruno", nome: "Bruno", livello: 3, attivo: true, personali: {}, locali: ["tuka", "meduza"], centri: [] },
  { username: "carla", nome: "Carla", livello: 3, attivo: true, personali: {}, locali: ["meduza"], centri: [12] },
];

async function apri(locali, centri) {
  const errori = [], posts = [];
  const vc = new VirtualConsole(); vc.on("jsdomError", e => errori.push(String(e.message).slice(0, 160)));
  const dom = new JSDOM(fs.readFileSync(file, "utf8"), { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.Element.prototype.scrollIntoView = noop; w.confirm = () => true; w.alert = noop; w.scrollTo = noop;
      w.MEDUZA_SESSIONE = { utente: "walter", livello: 1, locale: "meduza", locali: locali.map(l => l.id), nascoste: [], permessi: { contabili: true, accessi: true } };
      const stato = { utenti: utenti(), centri };
      const risp = (j) => Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve(JSON.parse(JSON.stringify(j))), text: () => Promise.resolve("") });
      const vista = () => ({ centri: stato.centri, io: { utente: "walter", nome: "Walter", livello: 1, fonte: "db" }, locali, utenti: stato.utenti, catalogo: [], default: {}, livelli: { 2: { salvati: {} }, 3: { salvati: {} } }, min_password: 10 });
      w.fetch = (url, o) => {
        const u = String(url).split("?")[0];
        if (u === "/api/accessi") {
          if (o && o.method === "POST") {
            const b = JSON.parse(o.body); posts.push(b);
            const x = stato.utenti.find(y => y.username === b.username);
            if (b.azione === "centri_utente") x.centri = b.reparti.slice();
            if (b.azione === "locali_utente") x.locali = b.locali.slice();
            return risp(Object.assign({ ok: true }, vista()));
          }
          return risp(vista());
        }
        return risp({});
      };
    } });
  const w = dom.window;
  await new Promise(f => w.addEventListener("load", f)); await attendi(150);
  w.MEDUZA_NAV("accessi"); await attendi(500);
  return { w, D: w.document, errori, posts, txt: el => el ? el.textContent.replace(/\s+/g, " ").trim() : "" };
}

(async () => {
  let P = await apri(LOCALI, CENTRI);
  const D = P.D, riga = nome => [...D.querySelectorAll("table.acc-ut tbody tr")].find(r => r.querySelector("td .mono") && r.querySelector("td .mono").textContent === nome);
  const th = [...D.querySelectorAll("table.acc-ut thead th")].map(x => x.textContent.trim());
  ok(th.includes("Locali e centri di costo") && !th.includes("Locali") && !th.includes("Centri di costo"), "una colonna sola «Locali e centri di costo» (visto: " + th.join(" | ") + ")");

  const a = riga("anna");
  const blocchi = [...a.querySelectorAll(".acc-sc")];
  ok(blocchi.length === 2 && /Tuka/.test(P.txt(blocchi[0])) && /Meduza/.test(P.txt(blocchi[1])), "per Anna due riquadri, uno per locale: Tuka e Meduza");
  const sel = b => [...b.querySelectorAll(".acc-chip input")].filter(i => i.checked).map(i => P.txt(i.parentNode));
  ok(JSON.stringify(sel(blocchi[0])) === JSON.stringify(["🍳 Cucina"]) && JSON.stringify(sel(blocchi[1])) === JSON.stringify(["Sala"]), "Anna: «Cucina» accesa nel Tuka e «Sala» nel Meduza (il caso di Walter)");
  ok(blocchi[0].querySelectorAll(".acc-chip").length === 3 && blocchi[1].querySelectorAll(".acc-chip").length === 2, "…e ogni riquadro ha SOLO i centri del suo locale (3 del Tuka, 2 del Meduza)");
  ok(/solo questo centro/.test(P.txt(blocchi[0])) && /solo questo centro/.test(P.txt(blocchi[1])), "…con la scritta «solo questo centro»");
  ok(!!blocchi[0].querySelector("[data-acc-loc]") && blocchi[0].querySelector("[data-acc-loc]").checked, "…e la casella «può entrare» del locale, accesa");

  const b = riga("bruno");
  ok(/nessuna scelta: usa tutti i centri/.test(P.txt(b)) && [...b.querySelectorAll(".acc-chip input")].every(i => !i.checked), "Bruno, nessun centro scelto: lo dice, «usa tutti i centri»");
  const w = riga("walter");
  ok(/tutti i centri/.test(P.txt(w)) && !w.querySelector(".acc-chip"), "il livello 1 non ha pulsanti: «tutti i centri»");
  const c = riga("carla"), bc = [...c.querySelectorAll(".acc-sc")];
  ok(bc[0].classList.contains("off") && /locale spento/.test(P.txt(bc[0])) && [...bc[0].querySelectorAll(".acc-chip input")].every(i => i.disabled), "Carla non entra nel Tuka: il riquadro è grigio, «locale spento» e i suoi centri sono fermi");
  ok(!bc[1].classList.contains("off") && JSON.stringify(sel(bc[1])) === JSON.stringify(["🔥 Braceria"]), "…nel Meduza ha la Braceria");

  /* un clic: Anna aggiunge Pizzeria (Tuka); parte l'elenco di TUTTI i locali insieme */
  [...blocchi[0].querySelectorAll(".acc-chip input")].find(i => /Pizzeria/.test(P.txt(i.parentNode))).click(); await attendi(250);
  const p1 = P.posts.find(x => x.azione === "centri_utente");
  ok(p1 && p1.username === "anna" && JSON.stringify(p1.reparti.slice().sort((x, y) => x - y)) === "[1,2,11]", "un clic su «Pizzeria» manda a /api/accessi gli id di tutti i locali: 1, 2 (Tuka) e 11 (Meduza) (" + JSON.stringify(p1 && p1.reparti) + ")");
  ok(JSON.stringify(sel([...riga("anna").querySelectorAll(".acc-sc")][0]).sort()) === JSON.stringify(["🍕 Pizzeria", "🍳 Cucina"].sort()) && /2 di 3 centri/.test(P.txt(riga("anna"))), "la schermata si ridisegna dalla risposta: «2 di 3 centri»");
  /* togliere l'ultimo centro di un locale = di nuovo tutti in quel locale */
  const a2 = riga("anna"); [...a2.querySelectorAll(".acc-sc")][1].querySelector(".acc-chip input").click(); await attendi(250);
  const p2 = P.posts.filter(x => x.azione === "centri_utente").pop();
  ok(JSON.stringify(p2.reparti.slice().sort((x, y) => x - y)) === "[1,2]" && /nessuna scelta/.test(P.txt([...riga("anna").querySelectorAll(".acc-sc")][1])), "tolta «Sala», nel Meduza non resta nessuna scelta: torna «usa tutti i centri»");
  /* togliere un locale */
  [...riga("bruno").querySelectorAll("[data-acc-loc]")].find(i => i.dataset.l === "tuka").click(); await attendi(250);
  const p3 = P.posts.find(x => x.azione === "locali_utente");
  ok(p3 && p3.username === "bruno" && JSON.stringify(p3.locali) === '["meduza"]', "togliere il Tuka a Bruno manda i locali rimasti: [meduza]");
  ok([...riga("bruno").querySelectorAll(".acc-sc")][0].classList.contains("off"), "…e il riquadro del Tuka diventa grigio");
  ok(!P.errori.length, "nessun errore JS" + (P.errori.length ? ": " + P.errori.slice(0, 2).join(" | ") : ""));

  /* un locale solo: niente casella del locale, restano i centri */
  P = await apri([LOCALI[1]], CENTRI.filter(x => x.locale === "meduza"));
  const r1 = [...P.D.querySelectorAll("table.acc-ut tbody tr")].find(r => r.querySelector("td .mono").textContent === "carla");
  ok([...P.D.querySelectorAll("table.acc-ut thead th")].some(x => x.textContent.trim() === "Centri di costo") && !r1.querySelector("[data-acc-loc]") && r1.querySelectorAll(".acc-chip").length === 2,
    "con un locale solo: colonna «Centri di costo», nessuna casella del locale, i centri come pulsanti");
  ok(!P.errori.length, "nessun errore JS (un locale)");

  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
