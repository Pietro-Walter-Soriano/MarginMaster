#!/usr/bin/env node
/* MEDUZA · check_canone_fattura.js — un canone «a fattura» (TIM Full Fibra 2,5 GIGA) ha la fattura come unita': il prezzo e' l'importo della fattura (16/11).
 *
 *   node scripts/check_canone_fattura.js        (dati finti in una cartella temporanea, nessun DB, nessun dato reale)
 *
 * Walter: «su TIM Full Fibra 2,5 GIGA considerare l'importo della fattura: l'unita' di misura diventa la singola fattura, dunque calcolare le variazioni di
 * prezzo e gli altri dati». In fattura la riga del canone porta quantita' e unita' a caso (un mese 1 «NR», un mese 30 «GG»): confrontare i prezzi unitari dava
 * variazioni senza senso. Qui si pretende che build_reale.js porti ogni riga come 1 FATTURA a prezzo = importo, e che:
 *   · le tre fatture mensili (importi 29,90 → 29,90 → 34,90) formino UNA serie in «FATTURA», con la variazione 29,90 → 34,90 (+16,7%);
 *   · la spesa e i totali di fattura non cambino (l'importo e' lo stesso);
 *   · un altro prodotto (non TIM) resti com'e': quantita' e unita' di fattura.
 */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

const T = fs.mkdtempSync(path.join(os.tmpdir(), "mdz-canone-"));
for (const d of ["scripts", "src", "config", "api"]) fs.cpSync(path.join(ROOT, d), path.join(T, d), { recursive: true });
fs.mkdirSync(path.join(T, "data", "reale"), { recursive: true });

const FORN = "TIM SPA", PIVA = "00488410010";
/* il canone arriva con quantita' e unita' diverse ogni mese: e' il difetto che la regola toglie */
const mesi = [["2026-08-05", "TIM Full Fibra 2,5 GIGA 01/08/26 - 31/08/26", 1, "NR", 29.9, 29.9, "T1"],
  ["2026-09-05", "TIM Full Fibra 2,5 GIGA 01/09/26 - 30/09/26", 30, "GG", 0.9967, 29.9, "T2"],
  ["2026-10-05", "TIM Full Fibra 2,5 GIGA 01/10/26 - 31/10/26", 1, "", 34.9, 34.9, "T3"]];
const fatture = mesi.map(([data, desc, qty, um, pu, tot, sdi], i) => ({ idSdi: sdi, numero: "N" + (i + 1), data, fornitore: FORN, piva: PIVA,
  righe: [{ descrizione: desc, unita: um, qty, prezzo_unitario: pu, pu_dich: pu, totale: tot }] }));
/* 17/11: anche il canone «TIM Guardian Silver Fisso» e' a fattura: tre mesi con quantita' e unita' diverse, importi 9,90 → 9,90 → 12,90 */
const mesiG = [["2026-08-05", "TIM Guardian Silver Fisso 01/08/26 - 31/08/26", 1, "NR", 9.9, 9.9, "G1"],
  ["2026-09-05", "TIM Guardian Silver Fisso 01/09/26 - 30/09/26", 30, "GG", 0.33, 9.9, "G2"],
  ["2026-10-05", "TIM Guardian Silver Fisso 01/10/26 - 31/10/26", 2, "", 6.45, 12.9, "G3"]];
mesiG.forEach(([data, desc, qty, um, pu, tot, sdi], i) => fatture.push({ idSdi: sdi, numero: "G" + (i + 1), data, fornitore: FORN, piva: PIVA,
  righe: [{ descrizione: desc, unita: um, qty, prezzo_unitario: pu, pu_dich: pu, totale: tot }] }));
/* un prodotto qualsiasi dello stesso fornitore, che NON deve cambiare */
fatture[0].righe.push({ descrizione: "ROUTER PROVA", unita: "PZ", qty: 2, prezzo_unitario: 50, pu_dich: 50, totale: 100 });
fs.writeFileSync(path.join(T, "data", "reale", "fatture.json"), JSON.stringify({ quando: "x", rotta: "prova", fatture,
  finestra: { dal: "2026-08-01", al: "2026-10-31" }, conteggi: {}, errori: [], avvisi: [], meta: [] }));
fs.writeFileSync(path.join(T, "data", "reale", "classificate.json"), JSON.stringify({ albero: [], livelli: {}, righe: fatture.flatMap(f => f.righe.map(r => ({
  data: f.data, fornitore: f.fornitore, descrizione: r.descrizione, totale: r.totale,
  categoria: "Utenze", sottocategoria: "Telefono e internet", gruppo: null, classe: "nonfood", ref_ok: false, motivo: "prova" }))) }));

try {
  const out = path.join(T, "tmp", "p.json");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  execFileSync(process.execPath, ["scripts/build_reale.js", "--payload=tmp/p.json"], { cwd: T, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  const P = JSON.parse(fs.readFileSync(out, "utf8"));
  const righe = P.acquisti.flatMap(f => f.righe.map(r => Object.assign({ _f: f }, r)));
  const tim = righe.filter(r => /TIM FULL FIBRA/i.test(r.descrizione || r.prodotto));
  ok(tim.length === 3, "le tre righe del canone sono nel payload (" + tim.length + ")");
  ok(tim.every(r => r.qty === 1 && r.unita === "FATTURA"), "ogni riga del canone è «1 FATTURA», qualunque quantità e unità avesse la fattura (" + tim.map(r => r.qty + " " + r.unita).join(" · ") + ")");
  ok(tim.map(r => r.totale).join() === "29.9,29.9,34.9" && tim.every(r => r.pu === undefined || Math.abs(r.pu - r.totale) < 1e-9),
    "il prezzo unitario è l'importo della fattura: " + tim.map(r => r.pu !== undefined ? r.pu : r.totale).join(" · "));
  const router = righe.find(r => /ROUTER PROVA/.test(r.descrizione || r.prodotto));
  ok(router && router.qty === 2 && router.unita === "PZ", "un prodotto qualsiasi resta com'è: 2 PZ (" + (router && router.qty + " " + router.unita) + ")");
  const tot = P.acquisti.reduce((t, f) => t + f.totale, 0);
  ok(Math.abs(tot - (29.9 + 29.9 + 34.9 + 100 + 9.9 + 9.9 + 12.9)) < 0.005, "i totali di fattura non cambiano (" + tot.toFixed(2) + " €)");
  const a = P.alert_prezzi.filter(x => /TIM FULL FIBRA/i.test(x.prodotto));
  ok(a.length === 1 && a[0].unita === "FATTURA" && a[0].prezzo_iniziale === 29.9 && a[0].prezzo_attuale === 34.9 && a[0].forniture === 3,
    "una serie di prezzo sola, in FATTURA, da 29,90 a 34,90 in 3 forniture (" + JSON.stringify(a.map(x => [x.unita, x.prezzo_iniziale, x.prezzo_attuale, x.forniture])) + ")");
  ok(a[0] && Math.abs(a[0].scostamento_pct - 16.7) < 0.06, "la variazione è +16,7% (" + (a[0] && a[0].scostamento_pct) + ")");
  /* TIM Guardian Silver Fisso: stessa regola */
  const gu = righe.filter(r => /TIM GUARDIAN SILVER FISSO/i.test(r.descrizione || r.prodotto));
  ok(gu.length === 3 && gu.every(r => r.qty === 1 && r.unita === "FATTURA"), "TIM Guardian Silver Fisso: ogni riga è «1 FATTURA», qualunque quantità e unità avesse la fattura (" + gu.map(r => r.qty + " " + r.unita).join(" · ") + ")");
  ok(gu.map(r => r.totale).join() === "9.9,9.9,12.9" && gu.every(r => r.pu === undefined || Math.abs(r.pu - r.totale) < 1e-9), "…con il prezzo unitario uguale all'importo della fattura");
  const ag = P.alert_prezzi.filter(x => /TIM GUARDIAN SILVER FISSO/i.test(x.prodotto));
  ok(ag.length === 1 && ag[0].unita === "FATTURA" && ag[0].prezzo_iniziale === 9.9 && ag[0].prezzo_attuale === 12.9 && ag[0].forniture === 3,
    "una serie di prezzo sola in FATTURA, da 9,90 a 12,90 in 3 forniture (" + JSON.stringify(ag.map(x => [x.unita, x.prezzo_iniziale, x.prezzo_attuale, x.forniture])) + ")");
  ok(ag[0] && Math.abs(ag[0].scostamento_pct - 30.3) < 0.06, "la variazione è +30,3% (" + (ag[0] && ag[0].scostamento_pct) + ")");
} catch (e) {
  ok(false, "build_reale.js non è girato: " + String(e.stderr || e.message || e).slice(0, 400));
}
fs.rmSync(T, { recursive: true, force: true });
console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
process.exit(ko ? 1 : 0);
