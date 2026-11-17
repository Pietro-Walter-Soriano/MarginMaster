#!/usr/bin/env node
/* MEDUZA · check_benchmark.js — il benchmark automatico: il prezzo piu' basso fra i fornitori (D-098).
 *
 *   python scripts/seed.py && node scripts/check_benchmark.js     (dati sintetici, nessun DB)
 *
 * Sull'app vera in JSDOM, Alert prezzi › «Benchmark» (D-113: una sezione sola per i benchmark scritti
 * a mano e per il valore piu' basso fra i fornitori, divisa per categoria e micro-categoria) e Articoli:
 *  - il caso che l'ha aperto: bicchieri di un solo fornitore da 0,39 a 0,54 escono (+38,5%);
 *  - cibo a peso: il benchmark e' il piu' basso della micro-categoria e della zona, fra tutti i
 *    fornitori (Polpo › Senegal, Prosciutto crudo); la Mauritania non fa da benchmark al Senegal;
 *  - tutto il resto: lo stesso articolo (un bicchiere da 200 cc non fa da benchmark a uno da 400,
 *    un gin a un altro gin), ma lo stesso articolo da due fornitori si confronta;
 *  - il benchmark scritto a mano vince, nella stessa riga, e il valore piu' basso resta scritto accanto;
 *  - il massimo e' quello REALE del periodo, con la sua fattura: niente da scrivere a mano;
 *  - tutti i prodotti, anche quelli pagati sempre al benchmark: ogni micro-categoria c'e';
 *  - categorie chiuse, al piu' 50 righe per micro-categoria e «Mostra tutti»;
 *  - in piu' e in meno per prodotto, per categoria e in totale, che segue la ricerca; le tappe;
 *  - la barra: fornitore, sottocategoria, zona, micro-categoria come chip, frecce e Backspace;
 *  - il nome apre la scheda, «Vedi in Alert prezzi» torna col prodotto cercato;
 *  - in Articoli il campo Benchmark vuoto propone il minimo fra i fornitori.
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
  /* 8. D-142: patate fritte e crocchè sono due micro-categorie, e il minimo e' quello dei 12 mesi. Le
     patate a 1,50 sono di 200 giorni fa (fuori dal trimestre, dentro i 12 mesi), quelle a 0,90 di 400
     (fuori); le crocchè costano piu' delle patate e non le prendono per benchmark. */
  const FRI = ["Surgelati", "Fritti e panificati surgelati"];
  compra(200, "SURGELATI ALFA", "PATATE FRITTE 9X9", ...FRI, "KG", 1.5, 50, { gruppo: "Patate fritte" });
  compra(400, "SURGELATI GAMMA", "PATATE FRITTE ECONOMY", ...FRI, "KG", 0.9, 50, { gruppo: "Patate fritte" });
  compra(5, "SURGELATI BETA", "PATATE STEAKHOUSE", ...FRI, "KG", 2, 50, { gruppo: "Patate fritte" });
  compra(4, "SURGELATI BETA", "CROCCHE DI PATATE", ...FRI, "KG", 4, 20, { gruppo: "Crocchè" });
  DATA.merceologia = Object.assign({}, DATA.merceologia || {}, {
    macro: { mappa: { Pesce: "FOOD", Carne: "FOOD", Ortofrutta: "FOOD", Surgelati: "FOOD", Bevande: "BEVERAGE", Materiali: "ATTREZZATURE E MATERIALI" },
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
  const pausa = ms => new Promise(r => setTimeout(r, ms));
  D.querySelector("#per button[data-k='90']").click();
  D.querySelector("#nav button[data-t='alert']").click();
  const tx = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const sez = () => D.getElementById("al-bench");

  /* 0. una sezione sola (D-113), e nessun «prezzo base» */
  ok(!!sez() && /^Benchmark — /.test(tx(sez().querySelector(".sez-t"))), "Alert prezzi ha UNA sezione «Benchmark — periodo»");
  ok(!D.getElementById("al-base") && !D.getElementById("al-verd")
    && !/Prezzi confrontati con il loro valore più basso|Variazioni rispetto al prezzo/.test(D.getElementById("s-alert").textContent),
    "non ci sono più «Variazioni rispetto al prezzo-base» né «Prezzi confrontati con il loro valore più basso»");
  ok(!/prezz[oi][ -](di )?base/i.test(D.getElementById("s-alert").textContent), "in Alert prezzi non c'è più la parola «prezzo base»");

  /* 1. divisi per categoria, chiusi: la testata dice quanti, spesa e differenze */
  const cats = () => [...sez().querySelectorAll("details.bn-cat")];
  const cat = nome => cats().find(d => tx(d.querySelector(".bn-cat-t b")) === nome);
  const apri = async nome => { const d = cat(nome); if (d) { d.open = true; await pausa(20); } return d; };
  ok(cats().length >= 4 && cats().every(d => !d.open) && !sez().querySelectorAll("tr[data-fq]").length,
    "divisi per categoria (" + cats().length + "), chiusi all'inizio, nessuna riga disegnata");
  const mat = cat("Materiali");
  ok(mat && /^163 prodotti · spesa .* · in più \+.* · in meno .* · saldo \+/.test(tx(mat.querySelector(".bn-cat-m")))
    && /ATTREZZATURE E MATERIALI/.test(tx(mat.querySelector(".bn-cat-t"))),
    "la testata di Materiali: «163 prodotti · spesa · in più · in meno · saldo», con la macro («" + tx(mat && mat.querySelector(".bn-cat-m")) + "»)");
  const ordine = cats().map(d => tx(d.querySelector(".bn-liv")));
  ok(ordine.indexOf("FOOD") < ordine.indexOf("BEVERAGE") && ordine.indexOf("BEVERAGE") < ordine.lastIndexOf("ATTREZZATURE E MATERIALI"),
    "le categorie nell'ordine delle macro: FOOD, BEVERAGE, ATTREZZATURE E MATERIALI");

  await apri("Materiali");
  const righe = () => [...sez().querySelectorAll("tbody tr[data-fq]")].filter(tr => !tr.hidden);
  const riga = (desc, forn) => righe().find(tr => tr.cells[0].textContent.indexOf(desc) === 0
    && (!forn || tr.cells[1].textContent === forn));
  const celle = tr => [...tr.cells].map(td => tx(td));
  const grp = () => [...sez().querySelectorAll("tr.bn-grp")].map(tr => tx(tr));
  /* D-132: due livelli dichiarati, la sottocategoria e sotto le sue micro-categorie */
  const subR = () => [...sez().querySelectorAll("tr.bn-sub")].map(tr => tx(tr));
  ok(subR().some(t => /Monouso e packaging\s*sottocategoria · 163 prodotti/.test(t)),
    "aperta Materiali: la sottocategoria «Monouso e packaging» ha la sua riga, coi suoi 163 prodotti (" + subR().join(" | ") + ")");
  ok(grp().some(t => /Posate\s*micro-categoria · 160 prodotti/.test(t)) && grp().some(t => /Piatti e bicchieri\s*micro-categoria · 2 prodotti/.test(t))
    && grp().some(t => /Tovaglioli e tovagliato\s*micro-categoria · 1 prodotto/.test(t)) && !grp().some(t => /Monouso e packaging ›/.test(t)),
    "sotto, le sue micro-categorie, ciascuna detta, senza ripetere la sottocategoria (" + grp().length + ")");
  const livelli = [...sez().querySelectorAll("tr.bn-sub, tr.bn-grp")].map(tr => tr.className);
  ok(livelli[0] === "bn-sub" && livelli.slice(1, 4).every(c => c === "bn-grp"), "prima la sottocategoria, poi le micro-categorie");
  ok(righe().length === 53 && /Mostra tutti i 160 prodotti/.test(tx(mat.querySelector("[data-bn-tutte]"))),
    "si disegnano al più 50 righe per micro-categoria (50 posate + 2 bicchieri + 1 tovagliolo): nessuna micro-categoria resta nascosta");

  /* 2. bicchieri Leuci: il caso che l'ha aperto */
  const bic = riga("BICCHIERE PET 400CC");
  if (bic) {
    const c = celle(bic);
    ok(/^0,39 €/.test(c[2]) && /valore più basso · il tuo minimo/.test(c[2]), "bicchieri: benchmark 0,39, il loro minimo, non il 200 cc a 0,05 (" + c[2] + ")");
    const fm = bic.cells[3].querySelector("a[data-bn-fatt]");
    ok(/^0,54 € 📄\+38,5%$/.test(c[3]) && !/\d\d\/\d\d\/\d{4}/.test(c[3]) && fm && /\d\d\/\d\d\/\d{4}/.test(fm.title),
      "massimo REALE del periodo: 0,54, il 📄 della fattura accanto e +38,5% sotto; la data solo nel tooltip del 📄 (D-131) (" + c[3] + ")");
    ok(bic.cells[3].querySelector("div.p.sm") && /\+38,5%/.test(bic.cells[3].querySelector("div.p.sm").textContent), "la percentuale sta sotto l'euro, su una riga sua");
    const mn = bic.cells[2].querySelector("[data-bn-min]");
    ok(mn && bic.cells[2].querySelector("a[data-bn-fatt]"), "il valore più basso: chi l'ha fatturato è cliccabile (scheda dell'articolo) e ha il suo 📄");
    ok(!!bic.cells[3].querySelector("a[data-bn-fatt]"), "e la fattura di quel prezzo a un clic");
    ok(/0,54 €.*\+38,5%/.test(c[4]), "ultimo 0,54, +38,5% sul benchmark (" + c[4] + ")");
    ok(/^\+150\D/.test(c[8]), "costo extra +150 € ((0,54−0,39)×1000): " + c[8]);
  } else ok(false, "i bicchieri di Cartaria Leuci ci sono");
  ok(!bic || !bic.querySelector("input"), "nessun campo da riempire nella riga: il massimo non si scrive a mano");
  const b200 = riga("BICCHIERE PP 200CC");
  ok(b200 && /= benchmark/.test(celle(b200)[4]) && /^0 €$|^0,00 €$/.test(celle(b200)[8].replace(/^\+/, "")),
    "anche il bicchiere da 200 cc pagato sempre uguale ha il suo benchmark: «= benchmark», costo extra 0 (" + (b200 && celle(b200)[8]) + ")");
  /* 3. prezzo anomalo: una riga come le altre */
  const tv = riga("TOVAGLIOLO 33X33");
  ok(tv && /\+2\.?900,0%/.test(celle(tv)[4]) && /^0,60 € 📄?\+2\.?900,0%/.test(celle(tv)[3]) && !/da verificare/.test(sez().textContent),
    "0,02 -> 0,60 (+2900%): una riga come le altre, il massimo è 0,60 (" + (tv && celle(tv)[3]) + ")");
  /* «Mostra tutti» della micro-categoria */
  mat.querySelector("[data-bn-tutte]").click();
  ok(righe().length === 163 && !mat.querySelector("[data-bn-tutte]"), "«Mostra tutti i 160 prodotti» disegna tutte le posate");
  /* ordinando, dentro ogni micro-categoria */
  sez().querySelector("thead th[data-bn-ord='0']").click();
  const pal = righe().map(tr => tr.cells[0].querySelector("b").textContent).filter(t => /^PALETTA/.test(t));
  ok(pal.length === 160 && pal.every((t, i) => !i || pal[i - 1].localeCompare(t, "it") <= 0) && /▲/.test(tx(sez().querySelector("thead th[data-bn-ord='0']"))),
    "clic su «Prodotto»: ordinati per nome dentro la micro-categoria, con la freccia");
  sez().querySelector("thead th[data-bn-ord='4']").click();

  /* 4. polpo per zona */
  await apri("Pesce");
  const pb = riga("POLPO VERACE SENEGAL T5");
  if (pb) {
    const c = celle(pb);
    ok(/^9,00 €/.test(c[2]) && /MARE NOSTRO SRL/.test(c[2]), "polpo T5: benchmark 9,00 di MARE NOSTRO, il più basso del Senegal (" + c[2] + ")");
    ok(/Polpo › Senegal · 2 fornitori/.test(c[0]), "dice con cosa si confronta: «Polpo › Senegal · 2 fornitori»");
    ok(/^11,50 € 📄?\+27,8%/.test(c[3]) && /\+27,8%/.test(c[4]) && /^\+90\D/.test(c[8]),
      "massimo 11,50 (+27,8%), ultimo +27,8%; costo extra (11−9)×20 + (11,5−9)×20 = +90 €: " + c[8]);
  } else ok(false, "il polpo del Senegal più caro c'è");
  const p6 = riga("POLPO SENEGAL T6 IQF");
  ok(p6 && /il tuo minimo/.test(celle(p6)[2]) && /= benchmark/.test(celle(p6)[4]), "il polpo che fa da benchmark c'è anche lui, al suo prezzo");
  ok(grp().some(t => /Polpo › Senegal\s*micro-categoria · 2 prodotti/.test(t)) && grp().some(t => /Polpo › Mauritania\s*micro-categoria · 1 prodotto/.test(t))
    && [...sez().querySelectorAll("tr.bn-sub")].some(tr => /Molluschi cefalopodi\s*sottocategoria/.test(tx(tr))),
    "Senegal e Mauritania sono due micro-categorie distinte, sotto la sottocategoria «Molluschi cefalopodi»");
  const pm = riga("POLPO MAURITANIA T6");
  ok(pm && /^7,00 €/.test(celle(pm)[2]) && /il tuo minimo/.test(celle(pm)[2]),
    "la Mauritania (7,00) ha il suo benchmark e non abbassa quello del Senegal");
  const ed = riga("POLPO EL DIABLO");
  ok(ed && /^12,00 €/.test(celle(ed)[2]) && !/Senegal/.test(celle(ed)[0]), "zona non riconosciuta: si confronta solo con se stesso");

  /* 5. benchmark a mano nella stessa sezione: vince, e il valore piu' basso resta scritto */
  await apri("Carne");
  const pr = riga("PROSCIUTTO CRUDO PARMA 18 MESI");
  ok(pr && /^15,00 € a mano/.test(celle(pr)[2]) && /valore più basso 9,80 € · SALUMI DEL SUD/.test(celle(pr)[2]),
    "Parma: benchmark 15,00 «a mano», e accanto il valore più basso 9,80 di SALUMI DEL SUD (" + (pr && celle(pr)[2]) + ")");
  ok(pr && /\+9,3%/.test(celle(pr)[4]) && /^\+11\D/.test(celle(pr)[8]), "16,40 = +9,3% sul benchmark a mano, costo extra +11,20 € ((16,40−15)×8)");
  ok(pr && pr.classList.contains("bn-man") && /1 a mano/.test(tx(cat("Carne").querySelector(".bn-cat-m"))),
    "la riga a mano si distingue, e la testata della categoria la conta");
  const cr = riga("CRUDO NAZIONALE S/O");
  ok(cr && /^9,80 €/.test(celle(cr)[2]) && !/a mano/.test(celle(cr)[2]), "il crudo nazionale resta sul valore più basso");
  await apri("Bevande");
  const gh = riga("GIN HENDRICKS CL70");
  ok(gh && /^28,00 € a mano/.test(celle(gh)[2]) && /^\+12\D/.test(celle(gh)[8]),
    "il gin comprato una volta, salvato con l'unità in minuscolo («pz»): benchmark a mano 28, +12,00 € ((30−28)×6)");
  const gb = riga("GIN BEEFEATER LT1", "ALTRE BEVANDE");
  ok(gb && /^12,00 €/.test(celle(gb)[2]) && /BEVANDE SPA/.test(celle(gb)[2]) && /stesso articolo da 2 fornitori/.test(celle(gb)[0]),
    "lo stesso gin da due fornitori si confronta: 14,00 contro 12,00 di BEVANDE SPA");
  ok(/senza acquisti nel periodo scelto/.test(sez().textContent) && /ARTICOLO MAI COMPRATO/.test(sez().textContent),
    "il benchmark a mano senza acquisti nel periodo è elencato, non sparisce");
  ok(/· 3 a mano · .* · 1 a mano senza acquisti/.test(tx(sez().querySelector(".sez-m"))),
    "il titolo conta i benchmark a mano e quelli senza acquisti («" + tx(sez().querySelector(".sez-m")) + "»)");

  /* 6. orata: differenze in piu' e in meno, e le tappe */
  const q = sez().querySelector("#bn-q");
  const scrivi = v => { q.value = v; q.dispatchEvent(new w.Event("input")); };
  scrivi("orata");
  const ora = riga("ORATA FRESCA 400/600");
  ok(ora && /^11,20 € a mano/.test(celle(ora)[2]) && /^\+2\D/.test(celle(ora)[8]) && /in più \+6,00 € · in meno −4,00 €/.test(celle(ora)[8]),
    "orata contro 11,20: saldo +2,00 €, in più +6,00 € ((11,50−11,20)×20), in meno −4,00 € ((11−11,20)×20) (" + (ora && celle(ora)[8]) + ")");
  const dTot = () => tx(sez().querySelector("[data-diff-tot]"));
  ok(/per la ricerca \(1 prodotto\): pagato in più del benchmark \+6,00 € · in meno −4,00 € · saldo \+2,00 € su 450,00 €/.test(dTot()),
    "con la ricerca «orata» il riepilogo è solo dell'orata (" + dTot() + ")");
  ora.querySelector("[data-bn-tappe]").click();
  const tap = sez().querySelector("tr.bn-tappe");
  const difT = tap ? [...tap.querySelectorAll("td[data-lab='Differenza']")].map(tx) : [];
  ok(difT.join(" | ") === "−4,00 € | +6,00 €" && /Sopra il benchmark: 1 gg · sotto: 1 gg/.test(tx(tap)) && /chiudi le tappe/.test(tx(riga("ORATA FRESCA 400/600"))),
    "«▸ tappe di prezzo» apre le tappe con la differenza in euro di ognuna: " + difT.join(" | "));
  riga("ORATA FRESCA 400/600").querySelector("[data-bn-tappe]").click();
  ok(!sez().querySelector("tr.bn-tappe"), "e si richiudono");
  scrivi("");
  /* il riepilogo del periodo e' la somma delle categorie */
  const num = t => +t.replace(/[^\d,−+-]/g, "").replace("−", "-").replace(",", ".");
  const somma = re => cats().reduce((t, d) => t + num((tx(d.querySelector(".bn-cat-m")).match(re) || [, "0"])[1]), 0);
  const piuT = num((dTot().match(/in più del benchmark (\S+ €)/) || [, "0"])[1]), menoT = num((dTot().match(/in meno (\S+ €)/) || [, "0"])[1]);
  ok(/^Nel periodo scelto: pagato in più del benchmark/.test(dTot()) && Math.abs(piuT - somma(/in più (\S+ €)/)) < 0.02
    && Math.abs(menoT - somma(/in meno (\S+ €)/)) < 0.02 && menoT < 0,
    "tolta la ricerca, il riepilogo del periodo è la somma delle categorie (in più " + piuT + ", in meno " + menoT + ")");

  /* 7. la barra: categoria, micro-categoria, zona, fornitore */
  scrivi("leuci");
  ok(righe().length === 2 && righe().every(tr => tr.cells[1].textContent === "CARTARIA LEUCI SRL"), "«leuci»: i prodotti del fornitore");
  scrivi("cefalopodi");
  ok(righe().every(tr => tr.dataset.fs === "Molluschi cefalopodi") && ["POLPO VERACE SENEGAL T5", "POLPO SENEGAL T6 IQF", "POLPO MAURITANIA T6", "POLPO EL DIABLO"].every(d => riga(d)),
    "«cefalopodi» (sottocategoria): solo i molluschi cefalopodi, con i 4 polpi della prova");
  scrivi("");
  q.focus();
  const sug = () => [...D.querySelectorAll("#bn-sug .pv-nodo")];
  const grpTutti = new Set(["Polpo", "Prosciutto crudo", "Piatti e bicchieri", "Gin", "Orata", "Posate", "Tovaglioli e tovagliato"]);
  const micro = sug().filter(el => /Micro-categoria ·/.test(tx(el))).map(el => tx(el.querySelector("b")));
  ok([...grpTutti].every(g => micro.indexOf(g) >= 0) && sug().some(el => /^🔹 Senegal/.test(tx(el)) && /Sottogruppo · 2$/.test(tx(el))),
    "entrando nella barra ci sono TUTTE le micro-categorie del periodo (" + micro.length + ") e le zone");
  const scegli = (cerca, nome, lab) => {
    scrivi(cerca);
    const el = sug().find(e => tx(e.querySelector("b")) === nome && tx(e).indexOf(lab + " ·") >= 0);
    if (el) el.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    return !!el;
  };
  ok(scegli("senegal", "Senegal", "Sottogruppo") && righe().length === 2 && righe().every(tr => /SENEGAL/.test(tr.cells[0].textContent)),
    "zona Senegal: i due polpi del Senegal");
  ok(scegli("pesca blu", "PESCA BLU SPA", "Fornitore") && righe().length === 1 && /POLPO VERACE SENEGAL T5/.test(righe()[0].cells[0].textContent),
    "zona Senegal + fornitore PESCA BLU: il solo T5");
  q.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
  ok(D.querySelectorAll("#bn-sel .pv-chip").length === 1 && righe().length === 2, "Backspace nel campo vuoto toglie l'ultima scelta");
  q.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
  scrivi("micro");
  ok(sug().length && sug().every(el => /Micro-categoria ·/.test(tx(el))), "scrivendo «micro» la lista ha solo micro-categorie");
  q.dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  const primo = tx(sug()[0].querySelector("b"));
  q.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  ok(new RegExp("Micro-categoria " + primo).test(tx(D.getElementById("bn-sel"))), "frecce + Invio scelgono dalla lista («" + primo + "»)");
  sez().querySelector("[data-bn-reset]").click();
  q.blur();

  /* 8. il nome apre la scheda dell'articolo */
  await apri("Pesce");
  riga("POLPO VERACE SENEGAL T5").querySelector("[data-bn-apri]").click();
  await pausa(20);
  const sch = D.querySelector("[data-alert-prod='POLPO VERACE SENEGAL T5']");
  ok(!!sch, "clic sul nome: si apre la scheda dell'articolo");

  /* 9. la scheda dell'articolo: prezzi contro l'automatico, e «Vedi in Alert prezzi» */
  /* D-133: il benchmark sta nella sua striscia (campo vuoto = l'automatico), la riga del minimo e' un link */
  const strisciaB = sch ? sch.closest(".sa-pan").querySelector(".sa-bn") : null;
  const inpS = strisciaB && strisciaB.querySelector("input[data-base-k]");
  const linkMin = strisciaB && strisciaB.querySelector("[data-sa-min]");
  ok(inpS && inpS.placeholder === "9,00" && /auto/.test(strisciaB.textContent)
    && /Minimo 12 mesi fra 2 fornitori in «Polpo › Senegal»/.test(strisciaB.textContent) && linkMin && /MARE NOSTRO SRL/.test(linkMin.textContent),
    "scheda: benchmark automatico 9,00 €/KG, «Minimo 12 mesi fra 2 fornitori in «Polpo › Senegal»», con chi e quando in un link");
  /* D-262: nella scheda del prodotto il benchmark sta IN ALTO, sopra il grafico dello storico prezzi (e non piu' sotto) */
  {
    const pan = sch.closest(".sa-pan"), bn = pan.querySelector(".sa-bn"), ch = pan.querySelector(".sa-ch"), pz = pan.querySelector(".sa-px, [data-sa-pt]");
    const prima = (a, b) => !!(a && b && (a.compareDocumentPosition(b) & w.Node.DOCUMENT_POSITION_FOLLOWING));
    ok(bn && ch && prima(bn, ch), "scheda: il benchmark sta SOPRA il grafico dello storico prezzi");
    ok(bn && pz && prima(pz, bn), "…e subito dopo i prezzi (minimo, massimo, medio, ultimo)");
    ok(pan.querySelectorAll(".sa-bn").length === 1, "…ed e' uno solo (non duplicato)");
  }
  const ultS = sch ? sch.closest(".sa-pan").querySelector("[data-sa-pt='ult']") : null;
  ok(ultS && /11,50\s€\/KG/.test(ultS.textContent) && /\+27,8%/.test(ultS.textContent), "scheda: l'ultimo prezzo 11,50 è +27,8% sul benchmark");
  /* la riga del minimo apre la sua scheda al posto di questa */
  if (linkMin) linkMin.click();
  await pausa(20);
  const schMin = D.querySelector(".sa-pan [data-alert-prod]");
  ok(schMin && schMin.dataset.alertProd !== "POLPO VERACE SENEGAL T5" && schMin.dataset.alertForn === "MARE NOSTRO SRL",
    "clic sulla riga del minimo: si apre la scheda dell'articolo di MARE NOSTRO SRL (" + (schMin && schMin.dataset.alertProd) + ")");
  riga("POLPO VERACE SENEGAL T5").querySelector("[data-bn-apri]").click();
  await pausa(20);
  D.querySelector("[data-alert-prod='POLPO VERACE SENEGAL T5']").click();
  await pausa(60);
  const visA = sez() ? [...sez().querySelectorAll("tbody tr[data-fq]")].filter(tr => !tr.hidden) : [];
  ok(sez() && sez().open && sez().querySelector("#bn-q").value === "POLPO VERACE SENEGAL T5"
    && visA.length === 1 && /POLPO VERACE SENEGAL T5/.test(visA[0].textContent) && D.getElementById("bn-sug").hidden,
    "«Vedi in Alert prezzi» apre il Benchmark con l'articolo già cercato");

  /* 10. Articoli: il campo Benchmark vuoto propone il minimo fra i fornitori */
  D.querySelector("#nav button[data-t='referenze']").click();
  const inp = D.querySelector("input[data-base-k='POLPO VERACE SENEGAL T5|PESCA BLU SPA|KG']");
  ok(inp && inp.value === "" && inp.placeholder === "min 9,00", "Articoli: il campo del polpo T5 propone «min 9,00» (" + (inp && inp.placeholder) + ")");
  /* D-176: il prezzo unitario e' quello scritto in fattura (`pu`); senza, totale / quantita'; in KG si divide per il peso */
  {
    const pu = w.MEDUZA.prezzoUnit;
    ok(pu({ totale: 34.56, qty: 7, pu: 4.937 }) === 4.937 && Math.abs(pu({ totale: 34.56, qty: 7 }) - 34.56 / 7) < 1e-12
      && Math.abs(pu({ totale: 50, qty: 20, kgU: 2.5, pu: 10 }) - 4) < 1e-12,
      "D-176: prezzoUnit usa il dichiarato (pu), poi totale/qty, e in KG divide il dichiarato per il peso");
  }
  /* 24/10: accanto al «min …» si legge chi lo applica: prezzo per unita', prodotto (o «di questo articolo»), fornitore, data */
  const chiT = inp && inp.parentElement.querySelector(".rb-chi");
  ok(chiT && /^9,00\s*€\/KG/.test(chiT.textContent.trim()) && !/·/.test(chiT.textContent) && /·/.test(chiT.title),
    "Articoli: sotto «min 9,00» resta solo il valore (chi lo applica sta nel titolo) (" + (chiT && chiT.textContent.trim()) + ")");
  const inpB = D.querySelector("input[data-base-k='BICCHIERE PET 400CC|CARTARIA LEUCI SRL|PZ']");
  ok(inpB && inpB.placeholder === "min 0,39", "Articoli: i bicchieri propongono «min 0,39»");
  const inpP = D.querySelector("input[data-base-k='PROSCIUTTO CRUDO PARMA 18 MESI|NORD SALUMI SRL|KG']");
  ok(inpP && inpP.value === "15" && /Benchmark/.test(inpP.title) && !/riferimento/.test(inpP.title),
    "Articoli: dove c'e' un benchmark scritto a mano resta quello, e il campo si chiama benchmark (" + (inpP && inpP.title) + ")");

  /* 11. D-142: micro-categorie a grana fine e minimo dei 12 mesi, con qualunque periodo */
  const bnFritti = async () => {
    D.querySelector("#nav button[data-t='alert']").click();
    await pausa(20);
    const q2 = sez().querySelector("#bn-q");               // la ricerca del punto 9 resta: si toglie
    q2.value = ""; q2.dispatchEvent(new w.Event("input"));
    await apri("Surgelati");
    const st = riga("PATATE STEAKHOUSE"), cq = riga("CROCCHE DI PATATE");
    return { st: st ? celle(st)[2] : "", cq: cq ? celle(cq)[2] : "", stG: st ? celle(st)[0] : "" };
  };
  for (const k of ["90", "15"]) {
    D.querySelector("#per button[data-k='" + k + "']").click();
    await pausa(20);
    const f = await bnFritti();
    /* 28/10: con più fornitori il benchmark è il più basso degli ULTIMI 6 MESI. L'1,50 di 200 giorni fa (ALFA) è fuori finestra,
       e lo 0,90 di 400 giorni fa fuori anche dai 12 mesi: resta il 2,00 di BETA. */
    ok(/^2,00 €/.test(f.st) && /SURGELATI BETA/.test(f.st) && /Patate fritte · 2 fornitori/.test(f.stG),
      "periodo " + k + " gg: le patate steakhouse hanno per benchmark 2,00 (BETA, ultimi 6 mesi), non 1,50 di 200 giorni fa né 0,90 di 400 (" + f.st + ")");
    ok(/^4,00 €/.test(f.cq) && /il tuo minimo/.test(f.cq),
      "periodo " + k + " gg: le crocchè hanno il loro benchmark 4,00, non le patate fritte (" + f.cq + ")");
  }
  D.querySelector("#per button[data-k='90']").click();

  ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  console.log(ko ? "\nBENCHMARK KO — " + ko + "/" + n : "\nBENCHMARK OK — " + n + " asserzioni");
  process.exit(ko ? 1 : 0);
});
