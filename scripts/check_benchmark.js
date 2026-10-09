#!/usr/bin/env node
/* MEDUZA · check_benchmark.js — il benchmark automatico: il prezzo piu' basso fra i fornitori (D-098).
 *
 *   python scripts/seed.py && node scripts/check_benchmark.js     (dati sintetici, nessun DB)
 *
 * Sull'app vera in JSDOM, Alert prezzi › «Prezzi confrontati con il loro valore più basso»,
 * «Variazioni rispetto al prezzo-base» (i benchmark scritti a mano, D-101) e Articoli:
 *  - il caso che l'ha aperto: bicchieri di un solo fornitore da 0,39 a 0,54 escono (+38,5%);
 *  - cibo a peso: il benchmark e' il piu' basso della micro-categoria e della zona, fra tutti i
 *    fornitori (Polpo › Senegal, Prosciutto crudo); la Mauritania non fa da benchmark al Senegal;
 *  - tutto il resto: lo stesso articolo (un bicchiere da 200 cc non fa da benchmark a uno da 400,
 *    un gin a un altro gin), ma lo stesso articolo da due fornitori si confronta;
 *  - il benchmark scritto a mano vince e l'automatico resta scritto accanto;
 *  - nessun limite: anche un +2900% e' una riga come le altre, e conta nel costo extra (D-100);
 *  - oltre le prime righe: nascoste, ma la ricerca le trova e «Mostra tutti» le apre;
 *  - in Articoli il campo Benchmark vuoto propone il minimo fra i fornitori;
 *  - prezzo-base (09/10): le differenze dal benchmark in piu' e in meno, per tappa, per prodotto e
 *    in totale, e il totale segue la ricerca.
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

const ZND = "Categoria non riconosciuta";
let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const fine = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  let nf = 0;
  const compra = (g, forn, desc, cat, sub, unita, p, qty, extra) => DATA.acquisti.push({ numero: "B" + (++nf), data: giorno(g),
    idSdi: "SDI-B-" + nf, fornitore: forn, totale: p * qty,
    righe: [Object.assign({ prodotto: desc, descrizione: desc, categoria: cat, sottocategoria: sub, unita, qty,
      prezzo_unitario: p, totale: p * qty }, extra || {})] });
  const MAT = ["Materiali", "Monouso e packaging"], PES = ["Pesce", "Molluschi cefalopodi"];
  const SAL = ["Carne", "Salumi e suino"], BEV = ["Bevande", "Liquori e distillati"];
  /* 1. il caso Leuci: un solo fornitore, la stessa descrizione, 0,39 -> 0,54 al pezzo */
  compra(40, "CARTARIA LEUCI SRL", "BICCHIERE PET 400CC", ...MAT, "PZ", 0.39, 1000, { gruppo: "Piatti e bicchieri" });
  compra(5, "CARTARIA LEUCI SRL", "BICCHIERE PET 400CC", ...MAT, "PZ", 0.54, 1000, { gruppo: "Piatti e bicchieri" });
  /* un bicchiere diverso, piu' economico, nella stessa micro-categoria: NON e' il benchmark del 400 */
  compra(20, "ALTRA CARTA SRL", "BICCHIERE PP 200CC", ...MAT, "PZ", 0.05, 2000, { gruppo: "Piatti e bicchieri" });
  compra(3, "ALTRA CARTA SRL", "BICCHIERE PP 200CC", ...MAT, "PZ", 0.05, 2000, { gruppo: "Piatti e bicchieri" });
  /* 2. polpo per zona, due fornitori, descrizioni diverse */
  compra(30, "MARE NOSTRO SRL", "POLPO SENEGAL T6 IQF", ...PES, "KG", 9, 20, { gruppo: "Polpo", zona: "Senegal" });
  compra(10, "PESCA BLU SPA", "POLPO VERACE SENEGAL T5", ...PES, "KG", 11, 20, { gruppo: "Polpo", zona: "Senegal" });
  compra(2, "PESCA BLU SPA", "POLPO VERACE SENEGAL T5", ...PES, "KG", 11.5, 20, { gruppo: "Polpo", zona: "Senegal" });
  compra(8, "MARE NOSTRO SRL", "POLPO MAURITANIA T6", ...PES, "KG", 7, 10, { gruppo: "Polpo", zona: "Mauritania" });
  compra(1, "MARE NOSTRO SRL", "POLPO MAURITANIA T6", ...PES, "KG", 7.5, 10, { gruppo: "Polpo", zona: "Mauritania" });
  /* zona non riconosciuta: non si confronta col Senegal, solo con se stesso */
  compra(6, "PESCA BLU SPA", "POLPO EL DIABLO", ...PES, "KG", 12, 10, { gruppo: "Polpo", zona: ZND });
  compra(4, "PESCA BLU SPA", "POLPO EL DIABLO", ...PES, "KG", 12, 10, { gruppo: "Polpo", zona: ZND });
  /* 3. prosciutti crudi: stessa micro-categoria, due fornitori */
  compra(25, "SALUMI DEL SUD", "CRUDO NAZIONALE S/O", ...SAL, "KG", 9.8, 8, { gruppo: "Prosciutto crudo" });
  compra(9, "NORD SALUMI SRL", "PROSCIUTTO CRUDO PARMA 18 MESI", ...SAL, "KG", 16.4, 8, { gruppo: "Prosciutto crudo" });
  /* 4. bevande: due gin diversi non si confrontano, lo stesso gin da due fornitori si' */
  compra(15, "BEVANDE SPA", "GIN HENDRICKS CL70", ...BEV, "PZ", 30, 6, { gruppo: "Gin" });
  compra(14, "BEVANDE SPA", "GIN BEEFEATER LT1", ...BEV, "PZ", 12, 6, { gruppo: "Gin" });
  compra(7, "ALTRE BEVANDE", "GIN BEEFEATER LT1", ...BEV, "PZ", 14, 6, { gruppo: "Gin" });
  /* 5. benchmark scritto a mano sulla Parma; 6. prezzo anomalo nello stesso articolo */
  compra(18, "CARTARIA LEUCI SRL", "TOVAGLIOLO 33X33", MAT[0], MAT[1], "PZ", 0.02, 5000, { gruppo: "Tovaglioli e tovagliato" });
  compra(2, "CARTARIA LEUCI SRL", "TOVAGLIOLO 33X33", MAT[0], MAT[1], "PZ", 0.6, 100, { gruppo: "Tovaglioli e tovagliato" });
  /* 6-bis. benchmark a mano con forniture sopra e sotto (09/10): le differenze in piu' e in meno */
  compra(12, "PESCA BLU SPA", "ORATA FRESCA 400/600", "Pesce", "Pesce fresco", "KG", 11, 20, { gruppo: "Orata" });
  compra(4, "PESCA BLU SPA", "ORATA FRESCA 400/600", "Pesce", "Pesce fresco", "KG", 11.5, 20, { gruppo: "Orata" });
  /* 7. tanti articoli in salita leggera: le righe oltre le prime si nascondono */
  for (let i = 1; i <= 160; i++) {
    compra(30, "MONOUSO TANTI SRL", "PALETTA N." + i, ...MAT, "PZ", 1, 10, { gruppo: "Posate" });
    compra(3, "MONOUSO TANTI SRL", "PALETTA N." + i, ...MAT, "PZ", 1.01, 10, { gruppo: "Posate" });
  }
  DATA.merceologia = Object.assign({}, DATA.merceologia || {}, {
    macro: { mappa: { Pesce: "FOOD", Carne: "FOOD", Ortofrutta: "FOOD", Bevande: "BEVERAGE", Materiali: "ATTREZZATURE E MATERIALI" },
      ordine: ["FOOD", "BEVERAGE", "ATTREZZATURE E MATERIALI", "FORNITURE GENERALI", "NON CLASSIFICATO"],
      non_classificato: "NON CLASSIFICATO" },
    zona_fallback: ZND, zone: { Polpo: ["Senegal", "Mauritania"] } });
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});

const errori = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errori.push(e.message));
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
      k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    w.Element.prototype.scrollIntoView = noop;
    /* benchmark a mano: la Parma; il gin comprato una volta, salvato da Articoli con l'unita' scritta
       in minuscolo; un articolo che nel periodo non si e' comprato */
    w.PREZZI_BASE_DB = { "PROSCIUTTO CRUDO PARMA 18 MESI|NORD SALUMI SRL|KG": 15, "GIN HENDRICKS CL70|BEVANDE SPA|pz": 28,
      "ARTICOLO MAI COMPRATO|NESSUNO SRL|KG": 5,
      /* comprata una volta sotto (11 × 20 kg) e una sopra (11,50 × 20 kg) il suo benchmark */
      "ORATA FRESCA 400/600|PESCA BLU SPA|KG": 11.2 };
    w.fetch = () => Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
  } });
const w = dom.window;

w.addEventListener("load", async () => {
  const D = w.document;
  D.querySelector("#per button[data-k='90']").click();
  D.querySelector("#nav button[data-t='alert']").click();
  const sez = D.getElementById("al-bench");
  ok(!!sez && /Prezzi confrontati con il loro valore più basso/.test(sez.querySelector("summary").textContent),
    "Alert prezzi ha la sezione «Prezzi confrontati con il loro valore più basso»");
  ok(!D.getElementById("al-verd"), "la vecchia «Frutta e verdura» non c'e' piu': e' dentro questa");
  const righe = () => [...sez.querySelectorAll("tbody tr[data-fq]")];
  const riga = (desc, forn) => righe().find(tr => tr.cells[0].textContent.indexOf(desc) === 0
    && (!forn || tr.cells[1].textContent === forn));
  const celle = tr => [...tr.cells].map(td => td.textContent.replace(/\s+/g, " ").trim());

  /* 1. bicchieri Leuci */
  const bic = riga("BICCHIERE PET 400CC");
  ok(!!bic, "i bicchieri di Cartaria Leuci da 0,39 a 0,54 ci sono");
  if (bic) {
    const c = celle(bic);
    ok(/^0,390 €/.test(c[2]) && /il tuo minimo/.test(c[2]), "benchmark 0,390: il loro minimo, non il 200 cc a 0,05 (" + c[2] + ")");
    ok(/0,540 €.*\+38,5%/.test(c[4]), "ultimo 0,540, +38,5% sul benchmark (" + c[4] + ")");
    ok(/^\+150\D/.test(c[8]), "costo extra +150 € ((0,54−0,39)×1000): " + c[8]);
  }
  ok(!riga("BICCHIERE PP 200CC"), "il bicchiere da 200 cc pagato sempre uguale non e' in elenco");

  /* 2. polpo per zona */
  const pb = riga("POLPO VERACE SENEGAL T5");
  ok(!!pb, "il polpo del Senegal piu' caro ci sono");
  if (pb) {
    const c = celle(pb);
    ok(/^9,000 €/.test(c[2]) && /MARE NOSTRO SRL/.test(c[2]), "benchmark 9,000 di MARE NOSTRO: il piu' basso del Senegal fra i fornitori (" + c[2] + ")");
    ok(/Polpo › Senegal · 2 fornitori/.test(c[0]), "dice con cosa si confronta: «📍 Polpo › Senegal · 2 fornitori»");
    ok(/\+27,8%/.test(c[4]) && /^\+90\D/.test(c[8]), "ultimo 11,50 = +27,8%; costo extra (11−9)×20 + (11,5−9)×20 = +90 €: " + c[8]);
  }
  ok(!riga("POLPO SENEGAL T6 IQF"), "il polpo che e' il benchmark (una fornitura al minimo) non e' in elenco");
  const pm = riga("POLPO MAURITANIA T6");
  ok(pm && /^7,000 €/.test(celle(pm)[2]) && /il tuo minimo/.test(celle(pm)[2]),
    "la Mauritania (7,00) ha il suo benchmark e non abbassa quello del Senegal");
  ok(!riga("POLPO EL DIABLO"), "zona non riconosciuta: si confronta solo con se stesso (sempre 12,00, niente da dire)");

  /* 3. prosciutto crudo: qui il valore piu' basso anche se c'e' un benchmark a mano (D-101) */
  const pr = riga("PROSCIUTTO CRUDO PARMA 18 MESI");
  ok(pr && /^9,800 €/.test(celle(pr)[2]) && /SALUMI DEL SUD/.test(celle(pr)[2]) && /benchmark a mano 15,000/.test(celle(pr)[2]),
    "Parma: qui vale il valore più basso (9,80 del crudo nazionale); il benchmark a mano (15) è scritto accanto");
  ok(pr && /\+67,3%/.test(celle(pr)[4]), "e l'ultimo prezzo si legge contro il valore più basso: 16,40 = +67,3%");

  /* 3-bis. Variazioni rispetto al prezzo-base: ogni benchmark scritto a mano esce (D-101) */
  const sb = D.getElementById("al-base");
  const blocco = nome => sb && [...sb.querySelectorAll("[data-fq]")].find(el => el.textContent.indexOf(nome) >= 0);
  const bP = blocco("PROSCIUTTO CRUDO PARMA 18 MESI"), bG = blocco("GIN HENDRICKS CL70");
  ok(bP && /benchmark 15,000 €\/KG/.test(bP.textContent) && /\+9,3%/.test(bP.textContent) && /\+11,20 €/.test(bP.textContent),
    "prezzo-base: la Parma contro i suoi 15 €/KG, 16,40 = +9,3% e costo extra +11,20 € ((16,40−15)×8)");
  ok(bG && /benchmark 28,000 €\/PZ/.test(bG.textContent) && /\+12,00 €/.test(bG.textContent),
    "prezzo-base: anche il gin comprato una volta sola, salvato con l'unità in minuscolo («pz»): +12,00 € ((30−28)×6)");
  ok(sb && /senza acquisti nel periodo scelto/.test(sb.textContent) && /ARTICOLO MAI COMPRATO/.test(sb.textContent),
    "prezzo-base: il benchmark senza acquisti nel periodo è elencato, non sparisce");
  ok(sb && /3 prodotti · \+29,20 € \/ −4,00 € · 1 senza acquisti/.test(sb.querySelector("summary").textContent), "e il titolo li conta, "
    + "con il totale in più e in meno: «" + (sb && sb.querySelector(".sez-m").textContent) + "»");

  /* 3-ter. differenze dal benchmark in piu' e in meno (09/10) */
  const tx = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const bS = blocco("ORATA FRESCA 400/600");
  ok(bS && /In più del benchmark\s*\+6,00 €\s*· in meno\s*−4,00 €\s*· saldo \(costo extra\)\s*\+2,00 €/.test(tx(bS)),
    "orata contro 11,20: in più +6,00 € ((11,50−11,20)×20), in meno −4,00 € ((11−11,20)×20), saldo +2,00 €");
  const difT = bS ? [...bS.querySelectorAll("td[data-lab='Differenza']")].map(tx) : [];
  ok(difT.join(" | ") === "−4,00 € | +6,00 €", "la tabella delle tappe ha la differenza in euro di ogni tappa: " + difT.join(" | "));
  const dTot = sb && sb.querySelector("[data-diff-tot]");
  ok(dTot && /in più del benchmark \+29,20 € · in meno −4,00 € · saldo \+25,20 € su 761,20 € di spesa/.test(tx(dTot)),
    "in cima alla sezione il totale del periodo: in più +29,20, in meno −4,00, saldo +25,20 su 761,20 € (" + tx(dTot) + ")");
  const qB = sb && sb.querySelector(".al-filtro[data-filtro='al-base'] [data-filtro-q]");
  if (qB) { qB.value = "orata"; qB.dispatchEvent(new w.Event("input")); }
  ok(dTot && /per la ricerca \(1 prodotto\): pagato in più del benchmark \+6,00 € · in meno −4,00 € · saldo \+2,00 € su 450,00 €/.test(tx(dTot)),
    "con la ricerca «orata» il totale è solo dell'orata (" + tx(dTot) + ")");
  if (qB) { qB.value = ""; qB.dispatchEvent(new w.Event("input")); }
  ok(dTot && /^Nel periodo scelto: pagato in più del benchmark \+29,20 €/.test(tx(dTot)), "tolta la ricerca torna il totale di tutti");

  /* 4. gin */
  ok(!riga("GIN HENDRICKS CL70"), "il gin piu' caro non prende come benchmark un altro gin");
  const gb = riga("GIN BEEFEATER LT1", "ALTRE BEVANDE");
  ok(gb && /^12,000 €/.test(celle(gb)[2]) && /BEVANDE SPA/.test(celle(gb)[2]) && /stesso articolo da 2 fornitori/.test(celle(gb)[0]),
    "lo stesso gin da due fornitori si confronta: 14,00 contro 12,00 di BEVANDE SPA");

  /* 5. prezzo anomalo */
  const tv = riga("TOVAGLIOLO 33X33");
  ok(tv && /\+2\.?900,0%/.test(celle(tv)[4]) && !/da verificare/.test(sez.textContent),
    "0,02 -> 0,60 (+2900%): una riga come le altre, niente «da verificare» (" + (tv && celle(tv)[4]) + ")");
  const desc = sez.querySelector(".sd").textContent;
  ok(!/esclusi/.test(desc), "e il costo extra totale la comprende");

  /* 6. oltre le prime righe: disegnate solo quando servono */
  const totale = +sez.querySelector(".sez-m").textContent.replace(/\D/g, "");
  ok(totale > 150 && righe().length === 150 && righe().every(tr => !tr.hidden),
    "si disegnano le prime 150 righe su " + totale + ", le altre solo quando servono");
  const nomi = new Set(righe().map(tr => tr.cells[0].querySelector("b").textContent));
  let nomeU = "";
  for (let i = 160; i >= 1 && !nomeU; i--) if (!nomi.has("PALETTA N." + i)) nomeU = "PALETTA N." + i;
  const q = sez.querySelector("[data-filtro-q]");
  q.value = nomeU; q.dispatchEvent(new w.Event("input"));
  const trU = riga(nomeU);
  ok(righe().length === totale && trU && !trU.hidden && righe().filter(tr => !tr.hidden).length === 1,
    "la ricerca disegna il resto e trova una riga che non c'era («" + nomeU + "»)");
  ok(trU && !!trU.querySelector("input[data-max-k]"), "la riga disegnata dopo ha il suo campo del prezzo massimo");
  q.value = ""; q.dispatchEvent(new w.Event("input"));
  const nasc = righe().filter(tr => tr.hidden);
  ok(trU && trU.hidden && nasc.length === totale - 150 && nasc.every(tr => tr.hasAttribute("data-oltre")),
    "tolta la ricerca, le " + nasc.length + " oltre le prime tornano nascoste");
  const btn = sez.querySelector("button[data-lunga-tutti]");
  btn.click();
  ok(righe().every(tr => !tr.hidden) && /Mostra solo i primi 150/.test(btn.textContent), "«Mostra tutti» le apre tutte");
  btn.click();
  ok(righe().filter(tr => tr.hidden).length === nasc.length, "e «Mostra solo i primi» le richiude");
  /* ordinando, «le prime» sono quelle del nuovo ordine */
  const thProd = sez.querySelector("thead th");
  thProd.click();
  const vis = righe().filter(tr => !tr.hidden).map(tr => tr.cells[0].querySelector("b").textContent);
  ok(vis.length === 150 && vis[0] <= vis[1], "ordinato per nome: le 150 visibili sono le prime in ordine alfabetico");

  /* 6-bis. vista per livelli: micro-categoria e zona (dopo le righe disegnate a richiesta: scegliere
     un livello le disegna tutte) */
  const lv = k => sez.querySelector("select[data-liv='" + k + "']");
  const sc = (k, v) => { lv(k).value = v; lv(k).dispatchEvent(new w.Event("change")); };
  const visB = () => righe().filter(tr => !tr.hidden).map(tr => tr.cells[0].querySelector("b").textContent);
  sc("grp", "Polpo");
  ok(visB().length >= 1 && visB().every(t => /POLPO/.test(t)) && [...lv("zona").options].some(o => /Senegal/.test(o.textContent)),
    "vista: micro-categoria Polpo, solo polpi, e la zona offre Senegal (" + visB().join(", ") + ")");
  sc("zona", "Mauritania");
  ok(visB().length === 1 && visB()[0] === "POLPO MAURITANIA T6" && /Polpo › .*Mauritania/.test(sez.querySelector("[data-vista-path]").textContent),
    "vista: Polpo › Mauritania, una riga, e il percorso è scritto in chiaro");
  sez.querySelector("[data-vista-reset]").click();

  /* 7. Articoli: il campo Benchmark vuoto propone il minimo fra i fornitori */
  D.querySelector("#nav button[data-t='referenze']").click();
  const inp = D.querySelector("input[data-base-k='POLPO VERACE SENEGAL T5|PESCA BLU SPA|KG']");
  ok(inp && inp.value === "" && inp.placeholder === "min 9,000", "Articoli: il campo del polpo T5 propone «min 9,000» (" + (inp && inp.placeholder) + ")");
  const inpB = D.querySelector("input[data-base-k='BICCHIERE PET 400CC|CARTARIA LEUCI SRL|PZ']");
  ok(inpB && inpB.placeholder === "min 0,390", "Articoli: i bicchieri propongono «min 0,390»");
  const inpP = D.querySelector("input[data-base-k='PROSCIUTTO CRUDO PARMA 18 MESI|NORD SALUMI SRL|KG']");
  ok(inpP && inpP.value === "15", "Articoli: dove c'e' un benchmark scritto a mano resta quello");

  /* la scheda dell'articolo: prezzi contro l'automatico, e da dove viene */
  D.querySelector("[data-ref-k='POLPO VERACE SENEGAL T5|PESCA BLU SPA|KG']").click();
  const sch = D.querySelector("[data-alert-prod='POLPO VERACE SENEGAL T5']");
  const testoS = sch ? sch.closest("div").parentElement.textContent : "";
  ok(/Benchmark automatico 9,000 €\/KG/.test(testoS) && /in «Polpo › Senegal» fra 2 fornitori/.test(testoS)
    && /MARE NOSTRO SRL/.test(testoS), "scheda: «Benchmark automatico 9,000 €/KG … in «Polpo › Senegal» fra 2 fornitori», con chi e quando");
  ok(/11,500 €\s*\+27,8% sul benchmark/.test(testoS), "scheda: l'ultimo prezzo 11,50 è +27,8% sul benchmark");
  /* «Vedi in Alert prezzi»: apre il benchmark gia' cercato */
  sch.click();
  await new Promise(r => setTimeout(r, 60));
  const sezA = D.getElementById("al-bench");
  const visA = sezA ? [...sezA.querySelectorAll("tbody tr[data-fq]")].filter(tr => !tr.hidden) : [];
  ok(sezA && sezA.open && sezA.querySelector("[data-filtro-q]").value === "POLPO VERACE SENEGAL T5"
    && visA.length === 1 && /POLPO VERACE SENEGAL T5/.test(visA[0].textContent),
    "«Vedi in Alert prezzi» apre «Prezzi confrontati con il loro valore più basso» con l'articolo gia' cercato");

  ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  console.log(ko ? "\nBENCHMARK KO — " + ko + "/" + n : "\nBENCHMARK OK — " + n + " asserzioni");
  process.exit(ko ? 1 : 0);
});
