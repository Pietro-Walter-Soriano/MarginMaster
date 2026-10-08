#!/usr/bin/env node
/* MEDUZA · diff_merceo.js — che cosa SPOSTA sul reale una modifica alla classificazione L0.
 *
 *   node scripts/diff_merceo.js [ref-git]        (default HEAD~1; gira sul Pi, serve data/reale)
 *
 * Il totale di riclassifica dice quanto scende «Non classificato», ma non dice quali righe GIA'
 * classificate una parola nuova si e' portata via: una regola che sbaglia ruba in silenzio e il
 * totale migliora lo stesso. Qui la stessa riga si classifica col config di `ref` e con quello
 * di adesso (stesso motore, stesse esatte, stesso lessico; senza la coerenza col fornitore, che
 * viene dopo) e si stampano:
 *   1. le righe uscite da Non classificato, per voce d'arrivo (il lavoro voluto);
 *   2. le righe passate da una voce all'altra (da guardare una per una);
 *   3. le righe tornate Non classificate (quasi sempre un errore);
 *   4. le righe che, nella STESSA sottocategoria, cambiano micro-categoria (gruppo) o zona. Aggiunto
 *      l'08/10 (D-099): una modifica ai soli gruppi lasciava 1-3 a zero righe e non diceva niente
 *      di cio' che si era davvero spostato.
 * Non scrive niente.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const ROOT = path.join(__dirname, "..");
const MER = require(path.join(ROOT, "src", "merceologia.js"));
const FORN = require(path.join(ROOT, "src", "fornitore.js"));

const ref = process.argv[2] || "HEAD~1";
const fFat = path.join(ROOT, "data", "reale", "fatture.json");
if (!fs.existsSync(fFat)) { console.error("✗ manca data/reale/fatture.json (gira sul Pi)"); process.exit(1); }
let vecchio;
try {
  vecchio = JSON.parse(execFileSync("git", ["show", ref + ":config/merceologia.json"],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 }));
} catch (e) { console.error("✗ git show " + ref + ":config/merceologia.json — " + e.message); process.exit(1); }
const nuovo = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "merceologia.json"), "utf8"));
const fLess = path.join(ROOT, "config", "lessico_ai.json");
const LESSICO = fs.existsSync(fLess) ? (JSON.parse(fs.readFileSync(fLess, "utf8")).voci || {}) : {};

const A = MER.classificatore(vecchio), B = MER.classificatore(nuovo);
const GA = MER.classificatoreGruppi(vecchio), GB = MER.classificatoreGruppi(nuovo);
const esito = (C, desc, opts) => {
  const e = C.classifica(desc, opts);
  return !e.ok && LESSICO[e.norm] ? Object.assign({}, LESSICO[e.norm], { ok: true }) : e;
};
const nomeVoce = e => e.ok ? e.categoria + " › " + e.sottocategoria + " [" + e.classe + "]" : null;
const nomeGruppo = g => (g.gruppo == null ? "(nessun gruppo)" : g.gruppo) + (g.zona != null ? " › " + g.zona : "");

const ING = JSON.parse(fs.readFileSync(fFat, "utf8"));
FORN.accorpa(ING.fatture);
const r2 = n => Math.round(n * 100) / 100;
const eu = n => n.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
let tot = 0;
const usciti = new Map(), spostate = [], tornati = [], gruppi = [];
for (const f of ING.fatture) for (const rg of f.righe || []) {
  const euro = Number(rg.totale) || 0;
  if (Math.abs(euro) < 0.005) continue;
  tot++;
  const desc = rg.descrizione != null ? rg.descrizione : rg.prodotto;
  const opts = { totale: rg.totale, fornitore: f.fornitore };
  const eA = esito(A, desc, opts), eB = esito(B, desc, opts);
  const a = nomeVoce(eA), b = nomeVoce(eB);
  const riga = { desc: String(desc || "").replace(/\s+/g, " ").slice(0, 70), forn: f.fornitore, euro, a, b };
  if (a === b) {
    /* stessa voce: cambia la micro-categoria dentro la sottocategoria? */
    if (b && eB.sottocategoria) {
      const ga = nomeGruppo(GA.classifica(desc, eB.sottocategoria)), gb = nomeGruppo(GB.classifica(desc, eB.sottocategoria));
      if (ga !== gb) gruppi.push(Object.assign(riga, { a: eB.sottocategoria + " › " + ga, b: gb }));
    }
    continue;
  }
  if (!a) { const u = usciti.get(b) || { righe: 0, euro: 0 }; u.righe++; u.euro += euro; usciti.set(b, u); }
  else if (!b) tornati.push(riga);
  else spostate.push(riga);
}

const somma = xs => xs.reduce((t, x) => t + x.euro, 0);
const nUsc = [...usciti.values()].reduce((t, u) => t + u.righe, 0), eUsc = [...usciti.values()].reduce((t, u) => t + u.euro, 0);
console.log("DIFF MERCEOLOGIA  " + ref + " → config di adesso  ·  " + tot + " righe con importo");
console.log("\n1. USCITE DA NON CLASSIFICATO: " + nUsc + " righe, " + eu(r2(eUsc)));
for (const [k, u] of [...usciti].sort((x, y) => y[1].euro - x[1].euro))
  console.log("   " + eu(r2(u.euro)).padStart(13) + "  " + String(u.righe).padStart(4) + "  " + k);

const elenca = (titolo, xs, quante) => {
  console.log("\n" + titolo + ": " + xs.length + " righe, " + eu(r2(somma(xs))));
  const g = new Map();
  for (const x of xs) {
    const k = x.desc + " | " + x.forn + " | " + (x.a || "Non classificato") + " → " + (x.b || "Non classificato");
    const v = g.get(k) || { n: 0, euro: 0 }; v.n++; v.euro += x.euro; g.set(k, v);
  }
  [...g].sort((x, y) => y[1].euro - x[1].euro).slice(0, quante)
    .forEach(([k, v]) => console.log("   " + eu(r2(v.euro)).padStart(13) + " (" + v.n + ") " + k));
  if (g.size > quante) console.log("   … altre " + (g.size - quante) + " forme");
};
elenca("2. SPOSTATE DA UNA VOCE ALL'ALTRA (da guardare)", spostate, 60);
elenca("3. TORNATE NON CLASSIFICATE", tornati, 20);

/* 4. Micro-categorie: prima il riepilogo per passaggio, poi le descrizioni da guardare */
console.log("\n4. CAMBIANO MICRO-CATEGORIA (stessa sottocategoria): " + gruppi.length + " righe, " + eu(r2(somma(gruppi))));
const pass = new Map();
for (const x of gruppi) { const k = x.a + " → " + x.b; const v = pass.get(k) || { n: 0, euro: 0 }; v.n++; v.euro += x.euro; pass.set(k, v); }
[...pass].sort((x, y) => y[1].euro - x[1].euro)
  .forEach(([k, v]) => console.log("   " + eu(r2(v.euro)).padStart(13) + "  " + String(v.n).padStart(4) + "  " + k));
if (gruppi.length) elenca("   dettaglio", gruppi, 80);
