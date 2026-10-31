#!/usr/bin/env node
/* MEDUZA · check_affidabilita.js — lo score di affidabilità del fornitore e le statistiche sugli aumenti (D-195).
 *   node scripts/check_affidabilita.js     (solo calcoli, nessun dato)
 * Numeri verificabili a mente: ogni caso dichiara cosa ci si aspetta e perché. */
"use strict";
const path = require("path");
const A = require(path.join(__dirname, "..", "src", "affidabilita.js"));
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const R = (f, prod, d, p, t) => ({ fornitore: f, prodotto: prod, unita: "KG", data: d, p, t: t == null ? p * 10 : t });
const giorni = (f, prod, prezzi, t) => prezzi.map((p, i) => R(f, prod, "2026-0" + (1 + i) + "-10", p, t));

/* ---- D-212 · le voci che non sono merce non fanno rincari */
ok(!A.eMerce("CAUZIONI") && !A.eMerce("ADDEBITO CAUZIONI") && !A.eMerce("Diritti amministrativi di procedura") && !A.eMerce("MANODOPERA")
  && !A.eMerce("S.I.A.E. abbonamento") && !A.eMerce("TRASPORTO") && A.eMerce("MOZZARELLA FIOR DI LATTE 1KG") && A.eMerce("POLPO SENEGAL") && A.eMerce(""),
  "cauzioni, diritti, manodopera, SIAE e trasporti non sono merce; mozzarella e polpo si");
ok(A.serie([R("F", "CAUZIONI", "2026-01-10", 2.5), R("F", "CAUZIONI", "2026-02-10", 62.5), R("F", "CAUZIONI", "2026-03-10", 2.5)]).length === 0,
  "una serie di cauzioni (2,5 → 62,5 → 2,5) non entra: niente rincari del 2.400%");
ok(A.serie(giorni("F", "MOZZARELLA", [10, 11, 12.1, 12.1])).length === 1, "…mentre la mozzarella sì");

/* ---- D-213 · su quanti prodotti sale: rincaro generale o su un solo prodotto */
{
  const a = [].concat(giorni("F", "A", [10, 11, 12.1, 13.3]), giorni("F", "B", [10, 11, 12.1, 13.3]), giorni("F", "C", [10, 10, 10, 10]));
  const b = [].concat(giorni("G", "A", [10, 11, 12.1, 13.3]), giorni("G", "B", [10, 10, 10, 10]), giorni("G", "C", [10, 10, 10, 10]));
  const sa = A.score(A.serie(a)), sb = A.score(A.serie(b));
  ok(sa.serie === 3 && sa.saliti === 2 && sb.serie === 3 && sb.saliti === 1, "il punteggio dice su quanti prodotti e' salito: 2 su 3 contro 1 su 3 (" + sa.saliti + "/" + sa.serie + ", " + sb.saliti + "/" + sb.serie + ")");
}

/* ---- i passaggi */
let s = A.serie(giorni("F", "X", [10, 10, 10, 10]))[0];
ok(s.acquisti === 4 && s.passaggi === 3 && s.rincari === 0 && s.ribassi === 0 && s.fermi === 3, "prezzo sempre uguale: 3 passaggi, nessun cambio");
s = A.serie(giorni("F", "X", [10, 10.05, 10, 10]))[0];
ok(s.rincari === 0 && s.ribassi === 0, "+0,5%: sotto la tolleranza dell'1%, è arrotondamento di fattura");
s = A.serie(giorni("F", "X", [10, 11, 12.1, 12.1]))[0];
ok(s.rincari === 2 && s.fermi === 1 && Math.abs(s.rincaroMedio - 10) < 1e-9, "10 → 11 → 12,1 → 12,1: due rincari del 10%, uno fermo");
ok(Math.abs(s.totale - 21) < 1e-9 && s.primo === 10 && s.ultimo === 12.1, "in tutto il prezzo è salito del 21% (da 10 a 12,1)");
s = A.serie(giorni("F", "X", [10, 9, 9.9, 9.9]))[0];
ok(s.rincari === 1 && s.ribassi === 1 && Math.abs(s.ribassoMedio + 10) < 1e-9 && Math.abs(s.rincaroMedio - 10) < 1e-9, "un ribasso del 10% e un rincaro del 10%: separati");
s = A.serie([R("F", "X", "2026-01-10", 10), R("F", "X", "2026-01-10", 12), R("F", "X", "2026-01-10", 11), R("F", "X", "2026-02-10", 11), R("F", "X", "2026-03-10", 11)])[0];
ok(s.acquisti === 3 && s.passaggi === 2 && s.rincari === 0, "tre acquisti nello stesso giorno contano come un solo prezzo (la mediana, 11)");
s = A.serie(giorni("F", "X", [10, 12]))[0];
ok(s.valutabile === false, "due soli acquisti: non c'è un andamento, la serie non è valutabile");
ok(A.serie([R("F", "X", "2026-01-10", 0), R("F", "X", "2026-02-10", -5), { fornitore: "F", prodotto: "X", data: "2026-03-10", p: NaN, t: 1 }]).length === 0, "prezzi nulli, negativi o non numeri: ignorati");
ok(A.serie(giorni("F", "X", [10, 11, 12])).length === 1 && A.serie([...giorni("F", "X", [10, 11, 12]), ...giorni("F", "Y", [1, 1, 1]), ...giorni("G", "X", [5, 5, 5])]).length === 3, "una serie per fornitore + prodotto (+ unità)");

/* ---- lo score */
const forn = (nome, listini) => listini.flatMap((p, i) => giorni(nome, "P" + i, p));
let sc = A.perFornitore(forn("FERMO", [[10, 10, 10, 10], [5, 5, 5, 5], [2, 2, 2, 2]]))[0];
ok(sc.score === 100 && sc.banda === "stabile", "tre prodotti sempre allo stesso prezzo: score 100, stabile");
sc = A.perFornitore(forn("RIBASSI", [[10, 9, 8, 7], [5, 4.5, 4, 3.5], [2, 1.8, 1.6, 1.4]]))[0];
ok(sc.score === 100, "solo ribassi: 100 (il ribasso non alza e non abbassa lo score)");
sc = A.perFornitore(forn("SALE", [[10, 12, 14.4, 17.28], [5, 6, 7.2, 8.64], [2, 2.4, 2.88, 3.456]]))[0];
ok(sc.score === 0 && sc.banda === "sale spesso" && sc.frequenza === 100 && sc.rincaroMedio === 20, "rincara a ogni passaggio del 20%: frequenza 100%, rincaro medio 20% → 100 − 60 − 40 = 0");
sc = A.perFornitore(forn("META", [[10, 11, 11, 11], [5, 5.5, 5.5, 5.5], [2, 2.2, 2.2, 2.2]]))[0];
ok(sc.frequenza === 33.3 && sc.rincaroMedio === 10 && sc.score === 60, "un rincaro del 10% ogni tre passaggi: 100 − 60×0,333 − 40×0,5 = 60 (" + sc.score + ")");
ok(sc.banda === "da tenere d'occhio", "60 è «da tenere d'occhio» (55-79)");
sc = A.perFornitore(forn("POCO", [[10, 12, 14, 16], [5, 6, 7, 8]]))[0];
ok(sc.score === null && sc.banda === "dati insufficienti", "due sole serie: niente cifra («dati insufficienti»)");
sc = A.perFornitore([...giorni("X", "A", [10, 11, 12]), ...giorni("X", "B", [10, 11, 12]), ...giorni("X", "C", [10, 11])])[0];
ok(sc.score === null && sc.serie === 2, "la serie di due acquisti non conta: restano due serie valutabili, e il fornitore non ha score");
/* il peso è la spesa: la serie grossa conta di più */
const mix = [...giorni("PESO", "GROSSO", [10, 10, 10, 10], 1000), ...giorni("PESO", "P1", [5, 6, 7.2, 8.64], 1), ...giorni("PESO", "P2", [5, 6, 7.2, 8.64], 1)];
sc = A.perFornitore(mix)[0];
ok(sc.score > 95, "il prodotto che pesa quasi tutta la spesa è fermo: lo score resta alto (" + sc.score + "), anche se gli altri due salgono del 20% ogni volta");
const mix2 = [...giorni("PESO", "GROSSO", [10, 12, 14.4, 17.28], 1000), ...giorni("PESO", "P1", [5, 5, 5, 5], 1), ...giorni("PESO", "P2", [5, 5, 5, 5], 1)];
ok(A.perFornitore(mix2)[0].score < 5, "se sale il prodotto che pesa quasi tutta la spesa, lo score crolla (" + A.perFornitore(mix2)[0].score + ")");

/* ---- la classifica: i peggiori prima, i senza score in coda */
const tutti = A.perFornitore([...forn("A-FERMO", [[10, 10, 10, 10], [5, 5, 5, 5], [2, 2, 2, 2]]), ...forn("B-SALE", [[10, 12, 14.4, 17.28], [5, 6, 7.2, 8.64], [2, 2.4, 2.88, 3.456]]),
  ...forn("C-POCO", [[10, 12, 14, 16]])]);
ok(tutti.map(x => x.fornitore).join() === "B-SALE,A-FERMO,C-POCO", "ordine: chi sale di più per primo, i fermi poi, i senza score in fondo (" + tutti.map(x => x.fornitore).join() + ")");

/* ---- i prodotti che cambiano di più */
const pr = A.prodottiInstabili([...giorni("F", "STABILE", [10, 10, 10, 10]), ...giorni("F", "CAMBIA", [10, 11, 10, 12]), ...giorni("F", "SALE", [10, 11, 12.1, 13.3]), ...giorni("F", "DUE", [1, 2])]);
ok(pr.map(x => x.prodotto).join() === "CAMBIA,SALE" || pr.map(x => x.prodotto).join() === "SALE,CAMBIA", "i prodotti fermi e quelli con due soli acquisti non compaiono (" + pr.map(x => x.prodotto).join() + ")");
const cam = pr.find(x => x.prodotto === "CAMBIA");
ok(cam.cambi === 3 && cam.quotaCambi === 100 && cam.rincari === 2 && cam.ribassi === 1, "10 → 11 → 10 → 12: tre cambi su tre passaggi (100%), due rincari e un ribasso");
ok(A.prodottiInstabili([...giorni("F", "RIB", [10, 9, 8, 7])], true).length === 0 && A.prodottiInstabili([...giorni("F", "RIB", [10, 9, 8, 7])], false).length === 1, "«solo rincari» toglie chi ha solo ribassi");
ok(A.banda(80) === "stabile" && A.banda(79) === "da tenere d'occhio" && A.banda(55) === "da tenere d'occhio" && A.banda(54) === "sale spesso" && A.banda(null) === "dati insufficienti", "le bande: 80, 55 e i bordi");

console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
process.exit(ko ? 1 : 0);
