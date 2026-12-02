#!/usr/bin/env node
/* MEDUZA · check_articolo_cerca.js — la ricerca approssimata di api/_lib/articolo_cerca.js (usata da /api/articolo, quindi dalla voce e dal bot).
 *   node scripts/check_articolo_cerca.js     (nessun dato, nessun database)
 * Fissa: parole storpite si trovano; un nome che non c'e' NON si inventa; due articoli diversi a testa a testa sono «ambiguo» e non si sceglie;
 * lo stesso articolo con lotto/sconto diversi non e' un rivale; il fornitore detto sposta la scelta. */
"use strict";
const C = require("../api/_lib/articolo_cerca.js");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const cat = [
  { fornitore: "TED1ONE SNC di TEDONE BIAGIO E GRAZIANO", descrizione: "POMODORI V.", righe: 12, ultima: "2026-11-30" },
  { fornitore: "TED1ONE SNC di TEDONE BIAGIO E GRAZIANO", descrizione: "POMODORI C.", righe: 12, ultima: "2026-11-30" },
  { fornitore: "VOLPE ROSA", descrizione: "MOZZARELLA DI BUFALA", righe: 9, ultima: "2026-11-26" },
  { fornitore: "VOLPE ROSA", descrizione: "MOZZARELLA DI BUFALA SCONTO 5%", righe: 2, ultima: "2026-11-20" },
  { fornitore: "CASEIFICIO ANDRIESE SRL", descrizione: "Mozzarella fior di latte", righe: 4, ultima: "2026-11-10" },
  { fornitore: "DULCIANDO SRL", descrizione: "Pomodoro San Marzano DOP cartone", righe: 3, ultima: "2026-11-28" },
];
let t = C.cerca(cat, "mozzarela bufala", "volpe rosa");
ok(t.migliore && t.migliore.descrizione === "MOZZARELLA DI BUFALA" && !t.ambiguo, "nome storpiato + fornitore: mozzarella di bufala, non ambiguo");
t = C.cerca(cat, "mozzarella bufala", "");
ok(t.migliore && /BUFALA/.test(t.migliore.descrizione) && !t.ambiguo, "la variante «sconto 5%» dello stesso articolo non e' un rivale");
t = C.cerca(cat, "caviale beluga", "");
ok(!t.migliore && !t.candidati.length, "un articolo che non c'e' non si inventa");
t = C.cerca(cat, "pomodori", "");
ok(t.ambiguo && t.alternative.length >= 2, "«pomodori» generico: ambiguo, con le alternative");
t = C.cerca(cat, "pomodori", "tedone");
ok(t.candidati.length >= 2 && /TED/.test(t.candidati[0].fornitore), "il fornitore detto porta Tedone in testa");
t = C.cerca(cat, "", "");
ok(!t.migliore, "prodotto vuoto: nessun risultato");
t = C.cerca(cat, "mozzarella", "");
ok(t.ambiguo, "mozzarella di fornitori e nomi diversi: ambiguo");
ok(C.stessoArticolo({ fornitore: "A", descrizione: "BURRO 250 G LOTTO 123" }, { fornitore: "A", descrizione: "BURRO 250 G LOTTO 456" }), "stesso articolo a meno del lotto");
ok(!C.stessoArticolo({ fornitore: "A", descrizione: "BURRO" }, { fornitore: "B", descrizione: "BURRO" }), "stesso nome, fornitore diverso: non e' lo stesso articolo");
console.log(`\n${n - ko}/${n} ok`);
process.exit(ko ? 1 : 0);
