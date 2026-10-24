#!/usr/bin/env node
/* MEDUZA · check_escluse_notturno.js — il notturno non conta le fatture escluse dai prezzi (D-155).
 *
 *   node scripts/check_escluse_notturno.js        (dati finti in una cartella temporanea, nessun DB, nessun dato reale)
 *
 * D-154 ha dato al cliente il modo di escludere una fattura dai prezzi (tabella `fattura_esclusa`): il browser lo
 * applica da solo, ma gli alert «Tutte le variazioni» arrivano dal notturno (build_reale.js, sul Pi). Qui si
 * pretende che il notturno faccia lo stesso:
 *   · senza esclusioni, la serie del prodotto va dal primo all'ultimo prezzo (10 → 15);
 *   · con la fattura a 15 € esclusa (`--escluse=`), l'ultimo prezzo e' 13: l'alert si accorcia;
 *   · se si escludono tutte le fatture di una serie, l'alert sparisce (non c'e' piu' un prezzo che cambia);
 *   · la SPESA non cambia: gli acquisti, le righe e i totali sono identici (la fattura e' vera);
 *   · un file illeggibile o assente non ferma il payload: nessuna esclusione, e lo dice.
 * build_reale.js legge data/reale/: la prova lo copia con src/ e config/ in una cartella a parte e non tocca il vero.
 */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

const T = fs.mkdtempSync(path.join(os.tmpdir(), "mdz-escluse-"));
for (const d of ["scripts", "src", "config", "api"]) fs.cpSync(path.join(ROOT, d), path.join(T, d), { recursive: true });
fs.mkdirSync(path.join(T, "data", "reale"), { recursive: true });

const FORN = "ITTICA PROVA SRL", PIVA = "01234567890";
const prezzi = [["2026-03-02", 10, "S1"], ["2026-04-06", 12, "S2"], ["2026-05-04", 13, "S3"], ["2026-06-01", 15, "S4"]];
const fatture = prezzi.map(([data, p, sdi], i) => ({ idSdi: sdi, numero: "N" + (i + 1), data, fornitore: FORN, piva: PIVA,
  righe: [{ descrizione: "GAMBERO PROVA 16/20", unita: "KG", qty: 10, prezzo_unitario: p, totale: 10 * p }] }));
fs.writeFileSync(path.join(T, "data", "reale", "fatture.json"), JSON.stringify({ quando: "x", rotta: "prova", fatture,
  finestra: { dal: "2026-03-01", al: "2026-06-30" }, conteggi: {}, errori: [], avvisi: [], meta: [] }));
fs.writeFileSync(path.join(T, "data", "reale", "classificate.json"), JSON.stringify({ albero: [], livelli: {}, righe: fatture.map(f => ({
  data: f.data, fornitore: f.fornitore, descrizione: f.righe[0].descrizione, totale: f.righe[0].totale,
  categoria: "Pesce", sottocategoria: "Crostacei", gruppo: "Gambero", classe: "merce", ref_ok: false, motivo: "prova" })) }));

function costruisci(escluse, extra) {
  const out = path.join(T, "tmp", "p.json");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const args = ["scripts/build_reale.js", "--payload=tmp/p.json"];
  if (escluse !== null) {
    const f = path.join(T, "tmp", "escluse.txt");
    fs.writeFileSync(f, escluse.join("\n") + "\n");
    args.push("--escluse=tmp/escluse.txt");
  }
  if (extra) args.push(extra);
  const testo = execFileSync(process.execPath, args, { cwd: T, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  return { P: JSON.parse(fs.readFileSync(out, "utf8")), testo };
}
const alertDi = P => P.alert_prezzi.find(a => /GAMBERO PROVA/i.test(a.prodotto));

try {
  const base = costruisci(null);
  const a0 = alertDi(base.P);
  ok(a0 && a0.prezzo_iniziale === 10 && a0.prezzo_attuale === 15 && a0.forniture === 4, "senza esclusioni: la serie va da 10 a 15 € in 4 forniture (" + JSON.stringify(a0 && [a0.prezzo_iniziale, a0.prezzo_attuale, a0.forniture]) + ")");
  ok(base.P.alert_meta.righe_scartate.fattura_esclusa === 0, "…e nessuna riga è scartata per esclusione");

  const ex = costruisci(["S4"]);
  const a1 = alertDi(ex.P);
  ok(a1 && a1.prezzo_iniziale === 10 && a1.prezzo_attuale === 13 && a1.forniture === 3 && a1.sdi_attuale === "S3",
    "con la fattura a 15 € esclusa: l'ultimo prezzo è 13 € (3 forniture, fattura S3) — " + JSON.stringify(a1 && [a1.prezzo_attuale, a1.forniture, a1.sdi_attuale]));
  ok(near(a1.scostamento_pct, 30), "…e la variazione è +30% e non +50% (" + (a1 && a1.scostamento_pct) + ")");
  ok(ex.P.alert_meta.righe_scartate.fattura_esclusa === 1, "il conteggio degli scarti dice 1 riga per fattura esclusa");

  /* la spesa non si tocca */
  const sp = P => P.acquisti.reduce((t, f) => t + f.righe.reduce((s, r) => s + r.totale, 0), 0);
  const nr = P => P.acquisti.reduce((t, f) => t + f.righe.length, 0);
  ok(sp(ex.P) === sp(base.P) && nr(ex.P) === nr(base.P) && ex.P.acquisti.length === 4,
    "la spesa e le righe sono identiche: la fattura è vera, resta nei totali (" + sp(ex.P) + " €, " + nr(ex.P) + " righe)");

  /* tutte escluse tranne una: nessun prezzo cambia, l'alert non c'è */
  const tutte = costruisci(["S2", "S3", "S4"]);
  ok(!alertDi(tutte.P), "escluse tutte le fatture tranne una: non c'è più un prezzo che cambia, l'alert sparisce");
  ok(sp(tutte.P) === sp(base.P), "…e la spesa è ancora la stessa");

  /* file di esclusioni vuoto o con righe sporche */
  const vuoto = costruisci([]);
  ok(alertDi(vuoto.P) && alertDi(vuoto.P).prezzo_attuale === 15, "file vuoto: nessuna esclusione");
  const sporco = costruisci(["", "  S4  ", "NON-ESISTE"]);
  ok(alertDi(sporco.P).prezzo_attuale === 13, "righe vuote e spazi ignorati, id sconosciuto innocuo");

  /* file illeggibile: non ferma il payload */
  const cattivo = execFileSync(process.execPath, ["scripts/build_reale.js", "--payload=tmp/p.json", "--escluse=tmp/non-c-e.txt"],
    { cwd: T, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  ok(alertDi(JSON.parse(fs.readFileSync(path.join(T, "tmp", "p.json"), "utf8"))).prezzo_attuale === 15, "file assente: il payload si fa lo stesso, senza esclusioni");

  /* una SOLA riga esclusa (D-175): fattura + descrizione normalizzata + centesimi, separati da tab */
  const righeEsc = lista => {
    fs.writeFileSync(path.join(T, "tmp", "righe-escluse.txt"), lista.join("\n") + "\n");
    return costruisci(null, "--righe-escluse=tmp/righe-escluse.txt");
  };
  const rg = righeEsc(["S4\tGAMBERO PROVA 16/20\t15000"]);
  const a2 = alertDi(rg.P);
  ok(a2 && a2.prezzo_attuale === 13 && a2.forniture === 3, "riga esclusa: l'ultimo prezzo è 13 € come con la fattura esclusa");
  ok(rg.P.alert_meta.righe_scartate.riga_esclusa === 1 && rg.P.alert_meta.righe_scartate.fattura_esclusa === 0, "…e lo scarto è contato come riga, non come fattura");
  ok(sp(rg.P) === sp(base.P) && nr(rg.P) === nr(base.P), "…la spesa e le righe restano identiche");
  const rg2 = righeEsc(["S4\tGAMBERO PROVA 16/20\t14999", "S3\tALTRA COSA\t13000"]);
  ok(alertDi(rg2.P).prezzo_attuale === 15 && rg2.P.alert_meta.righe_scartate.riga_esclusa === 0, "centesimi o descrizione diversi: nessuna riga esclusa");
  const rg3 = righeEsc(["S4\t gambero   prova 16/20 \t15000"]);
  ok(alertDi(rg3.P).prezzo_attuale === 15, "descrizione non normalizzata nel file: non combacia (il server la salva già normalizzata)");

  /* sync.js: la lettura sta dentro un SAVEPOINT (siamo in una transazione) e passa il file a build_reale */
  const sync = fs.readFileSync(path.join(ROOT, "scripts", "sync.js"), "utf8");
  ok(/SAVEPOINT escluse[\s\S]*FROM fattura_esclusa[\s\S]*RELEASE SAVEPOINT escluse[\s\S]*ROLLBACK TO SAVEPOINT escluse/.test(sync),
    "sync.js: legge fattura_esclusa dentro un SAVEPOINT (tabella assente = niente esclusioni, transazione intatta)");
  ok(/--escluse=\$\{path\.relative\(ROOT, fileEscluse\)\}/.test(sync), "sync.js: passa il file a build_reale.js con --escluse=");
  ok(/SAVEPOINT righe_escluse[\s\S]*FROM riga_esclusa[\s\S]*RELEASE SAVEPOINT righe_escluse[\s\S]*ROLLBACK TO SAVEPOINT righe_escluse/.test(sync),
    "sync.js: legge riga_esclusa dentro un SAVEPOINT");
  ok(/--righe-escluse=\$\{path\.relative\(ROOT, fileRighe\)\}/.test(sync), "sync.js: passa il file a build_reale.js con --righe-escluse=");
} finally {
  fs.rmSync(T, { recursive: true, force: true });
}

function near(a, b) { return Math.abs(a - b) < 0.05; }
console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
process.exit(ko ? 1 : 0);
