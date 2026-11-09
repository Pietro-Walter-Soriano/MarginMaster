#!/usr/bin/env node
/* MEDUZA · check_scarto.js — lo scarto % di un prodotto si ricorda e compare nella scheda dell'articolo (09/11).
 *
 *   python scripts/seed.py && node scripts/check_scarto.js     (dati sintetici, nessun DB)
 *
 * Richiesta di Walter: «quando si inserisce la % di scarto di un prodotto dal food cost, si memorizza e viene riproposta automaticamente ad un
 * successivo richiamo di quel prodotto. Sarebbe opportuno avere nell'anagrafica del prodotto la sua % di scarto e il relativo prezzo reale
 * d'acquisto al netto dello scarto.» Si pretende che:
 *   1. `scartoProdotto` legga lo scarto ricordato per descrizione + fornitore, con la stessa chiave normalizzata di pesi e unita' (maiuscole, spazi,
 *      forma societaria), e `null` dove non c'e'; un'altra scrittura dello stesso prodotto vale l'ultima; `scartoScritto` lo aggiorna e lo toglie;
 *   2. il prezzo reale al netto dello scarto segua la formula delle distinte (D-149: lordo = netto × (1 + scarto%)): 10 € al 10% = 11,00 €;
 *   3. la scheda dell'articolo mostri lo scarto e il prezzo reale (sull'ultimo prezzo, nell'unita' dei prezzi), e niente se lo scarto non c'e';
 *   4. la scheda si ridisegni da sola dopo un nuovo scarto ricordato (la memoria si aggiorna senza ricaricare).
 * La scrittura vera (tabella, audit, validazioni) e la riproposta in una distinta sono provate in check_foodcost.js, su un Postgres vero.
 * Le righe sono inventate qui: nessun dato del cliente.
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
const vicino = (a, b) => typeof a === "number" && Math.abs(a - b) < 1e-6;
const pausa = ms => new Promise(r => setTimeout(r, ms));
const tx = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";

const F1 = "ORTO FRESCO SRL", PROD = "ZUCCHINE TRIFOLATE 5KG", ALTRO = "CIPOLLE ROSSE";
/* il caso di Walter (09/11): cozze «a peso variabile», venduto a pezzi ma con il peso scritto fra parentesi nella descrizione */
const F2 = "ITTICA SUD SRL", COZZE = "COZZE O MITILI - ALLEVATO SPAGNA (MSM) - Peso var.";
const html = fs.readFileSync(file, "utf8").replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const MC = require(path.join(ROOT, "config", "merceologia.json")).macro;
  DATA.merceologia = Object.assign({}, DATA.merceologia, { macro: { mappa: MC.mappa, ordine: MC.ordine, non_classificato: MC.non_classificato } });
  const fine = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  let nf = 0;
  const compra = (g, forn, desc, cat, sub, unita, p, qty) => DATA.acquisti.push({ numero: "S" + (++nf), data: giorno(g),
    idSdi: "SDI-S-" + nf, fornitore: forn, totale: p * qty, righe: [{ prodotto: desc, categoria: cat, sottocategoria: sub, unita, qty, totale: p * qty }] });
  compra(20, F1, PROD, "Ortofrutta", "Verdura fresca", "KG", 2.0, 10);
  compra(5, F1, PROD, "Ortofrutta", "Verdura fresca", "KG", 2.5, 10);          // ultimo prezzo: 2,50 €/kg
  compra(6, F1, ALTRO, "Ortofrutta", "Verdura fresca", "KG", 1.2, 10);
  compra(8, F2, COZZE, "Pesce", "Molluschi", "KG", 3.2, 20);
  compra(2, F2, COZZE, "Pesce", "Molluschi", "KG", 3.5, 20);
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});

function apri(scarti) {
  const errori = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errori.push(e.message));
  const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
        k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.Element.prototype.scrollIntoView = noop;
      if (scarti) w.SCARTO_DB = scarti;
      w.fetch = () => Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
    } });
  return new Promise(r => dom.window.addEventListener("load", () => r({ w: dom.window, errori })));
}

(async () => {
  /* ---- 1. la memoria ---- */
  const { w, errori } = await apri([[PROD.toLowerCase() + "  ", F1.replace(" SRL", " S.R.L."), 10]]);
  const M = w.MEDUZA, D = w.document;
  ok(M.scartoProdotto(PROD, F1) === 10, "lo scarto ricordato si legge per descrizione + fornitore, anche se scritti in modo un po' diverso (maiuscole, spazi, S.R.L.)");
  ok(M.scartoProdotto(ALTRO, F1) === null && M.scartoProdotto(PROD, "ALTRO FORNITORE") === null, "un altro prodotto, o lo stesso da un altro fornitore, non ha scarto");
  M.scartoScritto([PROD, F1, 12.5]);
  ok(M.scartoProdotto(PROD, F1) === 12.5, "scartoScritto aggiorna la memoria (l'ultima scrittura vale)");
  M.scartoScritto([PROD, F1, null]);
  ok(M.scartoProdotto(PROD, F1) === null, "scartoScritto con null lo toglie");
  M.scartoScritto([PROD, F1, 10]);
  /* ---- 2. il prezzo reale ---- */
  ok(vicino(M.prezzoNettoScarto(10, 10), 11) && vicino(M.prezzoNettoScarto(2.5, 20), 3) && M.prezzoNettoScarto(2.5, 0) === null
    && M.prezzoNettoScarto(0, 10) === null && M.prezzoNettoScarto(2.5, 100) === null,
    "prezzo reale al netto dello scarto: 10 € col 10% = 11 €, 2,50 € al 20% = 3,00 €; senza scarto o prezzo non si inventa niente");
  /* ---- 3. la scheda ---- */
  D.querySelector("#per button[data-k='90']").click();
  await pausa(30);
  const scheda = () => D.getElementById("mdz-scheda-art-inner");
  w.MEDUZA_APRI_ARTICOLO({ prodotto: PROD, fornitore: F1 });
  await pausa(60);
  const sc = () => scheda() && scheda().querySelector(".sa-scarto");
  ok(!!sc() && /10%/.test(tx(sc())) && /prezzo reale/.test(tx(sc())) && /2,75\s*€\/KG/.test(tx(sc())),
    "la scheda mostra lo scarto 10% e il prezzo reale: ultimo 2,50 €/KG + 10% = 2,75 €/KG (" + tx(sc()) + ")");
  ok(/ultimo 2,50 €/.test(tx(sc())), "...dicendo da quale prezzo parte (l'ultimo pagato)");
  w.MEDUZA_APRI_ARTICOLO({ prodotto: ALTRO, fornitore: F1 });
  await pausa(60);
  ok(!sc(), "un prodotto senza scarto non ha il riquadro");
  /* ---- 4. un nuovo scarto ricordato ---- */
  M.scartoScritto([ALTRO, F1, 20]);
  w.MEDUZA_APRI_ARTICOLO({ prodotto: ALTRO, fornitore: F1 });
  await pausa(60);
  ok(!!sc() && /20%/.test(tx(sc())) && /1,44\s*€\/KG/.test(tx(sc())), "scritto uno scarto del 20% (1,20 €/kg), la scheda dice 1,44 €/KG (" + tx(sc()) + ")");
  /* ---- 5. il caso delle cozze: lo scarto ricordato (anche recuperato dalle distinte) compare nella scheda ---- */
  M.scartoScritto([COZZE, F2, 10]);
  w.MEDUZA_APRI_ARTICOLO({ prodotto: COZZE, fornitore: F2 });
  await pausa(60);
  ok(!!sc() && /10%/.test(tx(sc())) && /prezzo reale/.test(tx(sc())) && /3,85\s*€\/KG/.test(tx(sc())),
    "09/11 · cozze «Peso var.»: con lo scarto 10% la scheda dice 10% e prezzo reale 3,85 €/KG (ultimo 3,50 + 10%) (" + tx(sc()) + ")");
  ok(!errori.length, "nessun errore JavaScript" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  w.close();
  console.log("\n" + (n - ko) + "/" + n + " ok");
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
