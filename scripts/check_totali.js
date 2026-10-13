#!/usr/bin/env node
/* MEDUZA · check_totali.js — i totali per categoria mascherati al livello 2 (D-129).
 *
 *   python scripts/seed.py && node scripts/check_totali.js     (dati sintetici, nessun DB)
 *
 * Walter, 13/10: «dare possibilità di mascherare al livello 2 (di default deve essere mascherato) i
 * totali delle micro, macro e sottocategorie, ma non del singolo prodotto». Sull'app vera, in JSDOM:
 *  - permessi: «totali_categorie» spento di default per LV2 e LV3, sempre acceso per LV1, dipende dai
 *    dati contabili;
 *  - LV2 senza: nell'albero di Articoli spesa, quantità e percentuali di macro, categoria, sottocategoria
 *    e micro-categoria sono «•••»; nel Benchmark le testate di categoria e micro-categoria; nel Conto
 *    economico le righe per categoria (il totale delle materie prime resta); le righe del singolo
 *    prodotto restano coi loro euro;
 *  - LV2 col permesso, e il file senza sessione: i totali ci sono.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); process.exit(1); }
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const P = require(path.join(ROOT, "api", "_lib", "permessi.js"));

/* le macro arrivano col payload vero; il seed non le ha, e senza macro il benchmark non sa cos'e' merce */
const html0 = fs.readFileSync(file, "utf8").replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const D = JSON.parse(j);
  D.merceologia = Object.assign({}, D.merceologia || {}, { macro: { mappa: { Ortofrutta: "FOOD", Pesce: "FOOD", Carne: "FOOD",
    Latticini: "FOOD", Bevande: "BEVERAGE" }, ordine: ["FOOD", "BEVERAGE"], non_classificato: "NON CLASSIFICATO" } });
  return "var DATA = " + JSON.stringify(D) + ";\n";
});

function apri(sess) {
  const errori = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errori.push(e.message));
  const dom = new JSDOM(html0, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
        k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      if (sess) w.MEDUZA_SESSIONE = sess;
      w.PREZZI_BASE_DB = {};
      w.fetch = () => Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
    } });
  return new Promise(f => dom.window.addEventListener("load", () => setTimeout(() => f({ w: dom.window, errori }), 50)));
}
const tx = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
const vai = (w, t) => { const b = w.document.querySelector("#nav button[data-t='" + t + "']"); if (b) b.click(); return !!b; };
const sessione = (livello, salvati) => ({ utente: "prova", nome: "Prova", livello, fonte: "db", permessi: P.effettivi(livello, salvati) });

(async () => {
  /* --- 1. i permessi --- */
  const id = P.CATALOGO.find(p => p.id === "totali_categorie");
  ok(id && id.dipende === "contabili" && /maschera, non un segreto/.test(id.desc), "nel catalogo: «Totali per categoria — vedere», dipende dai dati contabili, e dice che è una maschera");
  ok(P.effettivi(2, {}).totali_categorie === false && P.effettivi(3, {}).totali_categorie === false && P.effettivi(1).totali_categorie === true,
    "di default spento per LV2 e LV3, sempre acceso per LV1");
  ok(P.effettivi(2, { totali_categorie: true }).totali_categorie === true
    && P.effettivi(2, { totali_categorie: true, contabili: false }).totali_categorie === false,
    "il dirigente lo accende per il LV2; senza dati contabili non vale");

  /* --- 2. LV2 di default: mascherati --- */
  {
    const { w, errori } = await apri(sessione(2, {}));
    const D = w.document;
    vai(w, "referenze");
    const mt = [...D.querySelectorAll("#s-referenze summary.mt .mt-v")];
    ok(mt.length > 3 && mt.every(v => tx(v) === "•••" && !/€/.test(v.textContent)),
      "Articoli: le " + mt.length + " righe di macro, categoria, sottocategoria e micro-categoria hanno «•••», nessun euro");
    ok(D.querySelector("#s-referenze .tot-mask[title*='dirigente']"), "la maschera dice perché e chi la apre");
    vai(w, "alert");
    const bench = D.getElementById("al-bench");
    if (bench) bench.open = true;
    await new Promise(f => setTimeout(f, 30));
    const cat = D.querySelector("#al-bench details.bn-cat");
    ok(cat && /•••/.test(tx(cat.querySelector(".bn-cat-m"))) && !/spesa|saldo/.test(tx(cat.querySelector(".bn-cat-m"))),
      "Benchmark: la testata di categoria ha «•••» al posto di spesa, in più, in meno e saldo");
    if (cat) { cat.open = true; cat.dispatchEvent(new w.Event("toggle")); }
    await new Promise(f => setTimeout(f, 30));
    const grp = cat && cat.querySelector("tr.bn-grp"), riga = cat && cat.querySelector("tbody tr[data-fq]");
    /* nel seed le micro-categorie non ci sono (D-132: senza, la riga non si scrive): si guardano quelle che ci sono */
    ok(!grp || [...cat.querySelectorAll("tr.bn-grp")].every(tr => /•••/.test(tx(tr)) && !/spesa/.test(tx(tr))), "Benchmark: le micro-categorie anche");
    const sub = cat && cat.querySelector("tr.bn-sub");
    ok(sub && /•••/.test(tx(sub)) && !/spesa/.test(tx(sub)), "Benchmark: e la sottocategoria (D-132)");
    ok(riga && /€/.test(riga.textContent), "Benchmark: la riga del singolo prodotto resta coi suoi euro");
    vai(w, "ce");
    const righe = [...D.querySelectorAll("#s-ce tbody tr")];
    const mp = righe.findIndex(tr => /Costo materie prime/.test(tx(tr))), ml = righe.findIndex(tr => /MARGINE LORDO/.test(tx(tr)));
    const sotto = righe.slice(mp + 1, ml);
    ok(mp >= 0 && /€/.test(righe[mp].textContent) && sotto.length && sotto.every(tr => /•••/.test(tx(tr)) && !/€/.test(tr.textContent)),
      "Conto economico: il totale delle materie prime resta, le " + sotto.length + " righe per categoria sono «•••»");
    vai(w, "acquisti");
    const bc = D.querySelector("#a-mode button[data-m='categoria']");
    if (bc) bc.click();
    const ra = [...D.querySelectorAll("#s-acquisti tbody tr")];
    ok(bc && ra.length && ra.every(tr => /•••/.test(tx(tr)) && !/€/.test(tr.textContent)), "Acquisti raggruppati per categoria: ogni riga «•••»");
    const bp = D.querySelector("#a-mode button[data-m='prodotto']");
    if (bp) bp.click();
    ok([...D.querySelectorAll("#s-acquisti tbody tr")].some(tr => /€/.test(tr.textContent)), "Acquisti per prodotto: gli euro ci sono");
    vai(w, "costi");
    const rc = [...D.querySelectorAll("#s-costi tbody tr")].filter(tr => /Variabile/.test(tx(tr)));
    ok(rc.length && rc.every(tr => /•••/.test(tx(tr))), "Struttura costi: le categorie d'acquisto «•••», le voci fisse restano");
    ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 2).join(" | ") : ""));
  }

  /* --- 3. LV2 col permesso, e senza sessione --- */
  for (const [lab, sess] of [["LV2 col permesso", sessione(2, { totali_categorie: true })], ["senza sessione (file dal disco)", null]]) {
    const { w } = await apri(sess);
    vai(w, "referenze");
    const mt = [...w.document.querySelectorAll("#s-referenze summary.mt .mt-v")];
    ok(mt.length > 3 && mt.every(v => /€/.test(v.textContent)) && !w.document.querySelector("#s-referenze .tot-mask"),
      lab + ": i totali dell'albero ci sono");
  }

  console.log((ko ? "FALLITO" : "OK") + " — " + (n - ko) + "/" + n);
  process.exit(ko ? 1 : 0);
})();
