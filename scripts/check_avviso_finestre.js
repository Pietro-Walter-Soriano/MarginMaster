#!/usr/bin/env node
/* MEDUZA · check_avviso_finestre.js — l'avviso dell'alert non copre MAI una finestra (22/11).
 *
 *   python scripts/seed.py && node scripts/check_avviso_finestre.js     (nessun DB, dati di prova)
 *
 * Walter, 22/11: «in Fornitori la ✕ non si vede, coperta dall'alert: sistema e controlla in TUTTE le sezioni». La prima correzione (D-278) nascondeva l'avviso solo con la classe
 * `mdz-scheda`, che solo la scheda prodotto e le Stats degli scontrini attivano: le finestre di Fornitori (scheda e «+ Fornitore / costo») e di Accessi (modifica persona, nuovo
 * utente) restavano scoperte. Ora lo nasconde un osservatore, per QUALUNQUE `.sa-ov` visibile. Qui, con l'avviso presente:
 *  1. senza finestre l'avviso si vede (non e' sparito per sempre);
 *  2. con una finestra aperta in ognuna delle sezioni che ne hanno una, sparisce;
 *  3. chiusa la finestra, torna;
 *  4. un `.sa-ov` nascosto (display:none, come quello creato a priori dalla scheda prodotto) NON lo nasconde;
 *  5. le finestre vere (Fornitori) lo nascondono davvero.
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

const errori = [];
const vc = new VirtualConsole(); vc.on("jsdomError", e => errori.push(String(e.message).slice(0, 160)));
const dom = new JSDOM(fs.readFileSync(file, "utf8"), { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    w.Element.prototype.scrollIntoView = noop; w.scrollTo = noop; w.confirm = () => true; w.alert = noop;
    w.MEDUZA_SESSIONE = { utente: "walter", livello: 1, locale: "meduza", locali: ["meduza"], nascoste: [],
      permessi: { contabili: true, totali_categorie: true, accessi: true, prezzi_base: true, reparti: true, costi_extra: true, promemoria: true, pagamenti: true } };
    const risp = (status, corpo) => Promise.resolve({ status, ok: status >= 200 && status < 300, json: () => Promise.resolve(JSON.parse(JSON.stringify(corpo))), text: () => Promise.resolve("") });
    w.fetch = url => (String(url).split("?")[0] === "/api/fornitori" ? risp(200, { ok: true, schema_ok: true, schede: [], documenti: [], obiettivi: [], resi: [], resi_ok: true }) : risp(404, { errore: "non in prova" }));
  } });
const w = dom.window;

(async () => {
  await new Promise(f => w.addEventListener("load", f));
  await attendi(150);
  const D = w.document;
  /* un avviso vero, come lo crea la pagina: dentro la barra del periodo */
  const bar = D.getElementById("mdz-barra");
  ok(!!bar, "la barra del periodo c'e'");
  const b = D.createElement("button"); b.type = "button"; b.id = "al-banner"; b.className = "al-banner"; b.textContent = "3 prodotti in aumento · 1 di rilievo"; bar.appendChild(b);
  const visibile = () => w.getComputedStyle(b).display !== "none";
  await attendi(60);
  ok(visibile(), "senza finestre l'avviso si vede");

  /* le finestre di OGNI sezione: la scheda prodotto (creata nascosta e poi aperta), Fornitori (scheda e nuovo), Accessi (modifica e nuovo), Stats scontrini */
  const finestre = [
    ["Articoli · scheda prodotto", "mdz-scheda-art", "class='sa-ov'"],
    ["Fornitori · scheda del fornitore", "fo-ov", "class='sa-ov'"],
    ["Fornitori · + Fornitore / costo", "nf-ov", "class='sa-ov'"],
    ["Accessi · modifica persona", "acc-modale", "class='sa-ov'"],
    ["Accessi · nuovo utente", "acc-nuovo", "class='sa-ov'"],
    ["Scontrini · Stats", "st-ov", "class='sa-ov'"],
  ];
  for (const [nome, id] of finestre) {
    const ov = D.createElement("div"); ov.id = id; ov.className = "sa-ov"; ov.innerHTML = "<div class='sa-pan'><button class='sa-x'>✕</button></div>";
    D.body.appendChild(ov); await attendi(80);
    ok(!visibile(), nome + ": con la finestra aperta l'avviso NON c'e' (la ✕ resta libera)");
    ov.remove(); await attendi(80);
    ok(visibile(), nome + ": chiusa la finestra l'avviso torna");
  }

  /* una finestra creata a priori ma nascosta (la scheda prodotto lo fa) non nasconde l'avviso */
  const nascosta = D.createElement("div"); nascosta.id = "mdz-scheda-art"; nascosta.className = "sa-ov"; nascosta.style.display = "none"; D.body.appendChild(nascosta); await attendi(80);
  ok(visibile(), "un .sa-ov nascosto (display:none) non nasconde l'avviso");
  nascosta.style.display = "block"; await attendi(80);
  ok(!visibile(), "…e appena si apre (display:block) l'avviso sparisce");
  nascosta.style.display = "none"; await attendi(80);
  ok(visibile(), "…e richiudendola torna");
  nascosta.remove();

  /* le finestre VERE di Fornitori */
  w.MEDUZA_NAV("fornitori"); await attendi(250);
  const apri = D.querySelector("[data-fo-apri]");
  if (apri) { apri.click(); await attendi(120); ok(!!D.getElementById("fo-ov") && !visibile(), "Fornitori (finestra vera): aperta la scheda di un fornitore l'avviso sparisce"); D.querySelector("[data-fo='chiudi']").click(); await attendi(120); ok(visibile(), "…e chiusa torna"); }
  const nuovo = D.querySelector("[data-fo='nuovo-fc']");
  if (nuovo) { nuovo.click(); await attendi(120); ok(!!D.getElementById("nf-ov") && !visibile(), "Fornitori (finestra vera): aperto «+ Fornitore / costo» l'avviso sparisce"); D.querySelector("[data-fo='nf-chiudi']").click(); await attendi(120); ok(visibile(), "…e chiusa torna"); }
  ok(!!apri && !!nuovo, "(nel test Fornitori ha un fornitore e il pulsante per crearne uno)");

  ok(errori.length === 0, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  console.log(ko ? "\nAVVISO-FINESTRE KO — " + ko + "/" + n : "\nAVVISO-FINESTRE OK — " + n + " asserzioni");
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
