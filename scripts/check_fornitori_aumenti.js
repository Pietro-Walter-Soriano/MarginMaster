#!/usr/bin/env node
/* MEDUZA · check_fornitori_aumenti.js — la «Variazione prezzi» di Fornitori (22/11).
 *
 *   python scripts/seed.py && node scripts/check_fornitori_aumenti.js     (nessun DB, dati di prova)
 *
 * Walter, 22/11: «nella scheda fornitore, in variazione prezzi, i riquadri devono stare tutti sopra, in linea: cinque rettangoli. E poter vedere questo dato con TUTTI i fornitori
 * in un elenco ordinabile per ordine alfabetico, %, soldi e data.» Qui:
 *  1. nella scheda di un fornitore i riquadri sono CINQUE e la griglia ne mette cinque per riga;
 *  2. l'elenco «Aumenti per fornitore» ha una tendina «Ordina per» con alfabetico, %, soldi, data, e ognuna cambia davvero l'ordine delle righe.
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

/* tre fornitori con 3 acquisti ciascuno dello stesso prodotto, prezzi che salgono in modo diverso, e date dell'ultimo aumento diverse */
const PROVE = [
  { f: "ZETA FRUTTA SRL", prod: "LIMONI", prezzi: [1.0, 1.1, 1.2], gg: [60, 30, 4] },        // +20%  : 2,00 € in piu' su 10 kg  (ultimo aumento: 4 giorni fa)
  { f: "ALFA ORTO SRL", prod: "POMODORI", prezzi: [2.0, 2.4, 3.0], gg: [58, 28, 20] },       // +50%  : il piu' alto in % e in soldi (ultimo aumento: 20 giorni fa)
  { f: "MEDIO BAR SRL", prod: "TONICA", prezzi: [1.0, 1.0, 1.05], gg: [55, 25, 12] },        // +5%   : il piu' basso (ultimo aumento: 12 giorni fa)
];
let html = fs.readFileSync(file, "utf8").replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const fine = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  PROVE.forEach((x, i) => x.prezzi.forEach((p, k) => DATA.acquisti.push({ numero: "V" + i + k, data: giorno(x.gg[k]), idSdi: "SDI-V" + i + k, fornitore: x.f, totale: p * 10,
    righe: [{ prodotto: x.prod, descrizione: x.prod, categoria: "Ortofrutta", sottocategoria: "Frutta", unita: "KG", qty: 10, prezzo_unitario: p, totale: p * 10 }] })));
  DATA.merceologia = Object.assign({}, DATA.merceologia || {}, { macro: { mappa: { Ortofrutta: "FOOD" }, ordine: [], non_classificato: "NON CLASSIFICATO" } });
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});
const errori = [];
const vc = new VirtualConsole(); vc.on("jsdomError", e => errori.push(String(e.message).slice(0, 160)));
const dom = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    w.Element.prototype.scrollIntoView = noop; w.scrollTo = noop;
    w.MEDUZA_SESSIONE = { utente: "walter", livello: 1, locale: "meduza", locali: ["meduza"], nascoste: [],
      permessi: { contabili: true, totali_categorie: true, accessi: true, prezzi_base: true, reparti: true, costi_extra: true, promemoria: true, pagamenti: true } };
    const risp = (status, corpo) => Promise.resolve({ status, ok: status >= 200 && status < 300, json: () => Promise.resolve(JSON.parse(JSON.stringify(corpo))), text: () => Promise.resolve("") });
    w.fetch = url => (String(url).split("?")[0] === "/api/fornitori" ? risp(200, { schema_ok: true, schede: [], documenti: [], obiettivi: [] }) : risp(404, { errore: "non in prova" }));
  } });
const w = dom.window;

(async () => {
  await new Promise(f => w.addEventListener("load", f));
  await attendi(150);
  const D = w.document, txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  D.querySelector("#per button[data-k='90']").click(); await attendi(120);
  w.MEDUZA_NAV("fornitori"); await attendi(250);

  /* ---- 1. la scheda del fornitore: cinque riquadri in una riga ---- */
  const apri = [...D.querySelectorAll("[data-fo-apri]")].find(b => /ALFA ORTO/.test(b.textContent));
  ok(!!apri, "«ALFA ORTO SRL» e' nell'elenco dei fornitori");
  apri.click(); await attendi(60);
  [...D.querySelectorAll("[data-fo-sez]")].find(b => b.dataset.foSez === "variazioni").click(); await attendi(60);
  const blocco = D.querySelector(".fo-aum");
  ok(!!blocco && D.querySelectorAll(".fo-aum .sa-px > .sa-k").length === 5, "la variazione prezzi ha CINQUE riquadri (Aumento, Aumenti €, Ribassi, Differenza, Prodotti saliti) (" + D.querySelectorAll(".fo-aum .sa-px > .sa-k").length + ")");
  const etichette = [...D.querySelectorAll(".fo-aum .sa-px > .sa-k .sa-kl")].map(e => txt(e));
  ok(etichette.join("|") === "Aumento|Aumenti €|Ribassi|Differenza|Prodotti saliti", "…nell'ordine: " + etichette.join(" | "));
  const css = [...D.querySelectorAll("style")].map(s => s.textContent).join("");
  ok(/\.fo-aum \.sa-px\{[^}]*grid-template-columns:repeat\(5,/.test(css), "…e la griglia della scheda fornitore mette cinque colonne (una riga sola su schermo largo)");
  ok(/Aumenti €\+14,00 €/.test(txt(D.querySelector(".fo-aum .sa-px"))) && /Prodotti saliti1 su 1/.test(txt(D.querySelector(".fo-aum .sa-px"))), "(i numeri sono quelli del fornitore: pomodori 2,00 → 2,40 → 3,00 su 10 kg = +14,00 € pagati in piu', 1 prodotto su 1)");
  D.querySelector("[data-fo='chiudi']").click(); await attendi(40);

  /* ---- 2. l'elenco di tutti i fornitori, ordinabile ---- */
  const sez = D.getElementById("fo-aum");
  ok(!!sez, "in Fornitori c'e' la sezione «Aumenti per fornitore»");
  sez.open = true; sez.dispatchEvent(new w.Event("toggle")); await attendi(120);
  const sel = D.getElementById("fo-aum-ord");
  ok(!!sel, "…con la tendina «Ordina per»");
  const opz = sel ? [...sel.options].map(o => o.textContent) : [];
  ok(["A → Z", "Z → A", "%", "€", "recente", "vecchio"].every(k => opz.some(t => t.indexOf(k) >= 0)), "la tendina ha alfabetico (A→Z, Z→A), % , soldi (€) e data (piu' recente / piu' vecchio): " + opz.length + " voci");
  const nomi = () => [...D.querySelectorAll("#fo-aum-r tbody tr td:first-child")].map(td => txt(td)).filter(t => PROVE.some(p => t.indexOf(p.f) >= 0));
  /* la tendina sta dentro il blocco che si ridisegna a ogni scelta: ogni volta si rilegge dal documento */
  const vai = async v => { const e = D.getElementById("fo-aum-ord"); e.value = v; e.dispatchEvent(new w.Event("change", { bubbles: true })); await attendi(80); };
  await vai("fornitore:1");
  ok(nomi().join("|") === "ALFA ORTO SRL|MEDIO BAR SRL|ZETA FRUTTA SRL", "A → Z: " + nomi().join(", "));
  await vai("fornitore:-1");
  ok(nomi().join("|") === "ZETA FRUTTA SRL|MEDIO BAR SRL|ALFA ORTO SRL", "Z → A: " + nomi().join(", "));
  await vai("pct:-1");
  ok(nomi().join("|") === "ALFA ORTO SRL|ZETA FRUTTA SRL|MEDIO BAR SRL", "% dal più alto (+50, +20, +5): " + nomi().join(", "));
  await vai("pct:1");
  ok(nomi().join("|") === "MEDIO BAR SRL|ZETA FRUTTA SRL|ALFA ORTO SRL", "% dal più basso: " + nomi().join(", "));
  await vai("eur:-1");
  ok(nomi()[0] === "ALFA ORTO SRL", "soldi dal più alto: in testa il fornitore con piu' euro pagati in piu' (" + nomi().join(", ") + ")");
  await vai("data:-1");
  ok(nomi().join("|") === "ZETA FRUTTA SRL|MEDIO BAR SRL|ALFA ORTO SRL", "data: prima l'ultimo aumento più recente (4, 12, 20 giorni fa): " + nomi().join(", "));
  await vai("data:1");
  ok(nomi().join("|") === "ALFA ORTO SRL|MEDIO BAR SRL|ZETA FRUTTA SRL", "data: dal più vecchio: " + nomi().join(", "));
  D.querySelector("[data-fo-aumord='fornitore']").click(); await attendi(60);
  ok(D.getElementById("fo-aum-ord").value === "fornitore:1" || D.getElementById("fo-aum-ord").value === "fornitore:-1", "cliccando l'intestazione di una colonna la tendina la segue (restano d'accordo)");
  ok(errori.length === 0, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  console.log(ko ? "\nFORNITORI-AUMENTI KO — " + ko + "/" + n : "\nFORNITORI-AUMENTI OK — " + n + " asserzioni");
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
