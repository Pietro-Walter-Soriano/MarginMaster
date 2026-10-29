#!/usr/bin/env node
/* MEDUZA · check_tabelle_centrate.js — i valori sono centrati sotto il nome della colonna, e il CSS tiene tutto in vista (29/10).
 *   node scripts/check_tabelle_centrate.js        (legge solo src/cruscotto.html: nessun browser, nessun DB)
 *
 * Walter: «su ogni sezione TUTTO deve essere gia' visibile anche con la barra di sinistra aperta. Centrare il valore rispetto al nome
 * colonna, ovunque». Il vero controllo e' una misura in un browser (larghezza della pagina vs tabella, a 1366px, menu aperto): la fa
 * un browser vero (Edge headless, a mano), perche' dipende dal motore di layout. Qui si fissano le regole di CSS che la rendono vera, cosi' nessuno le
 * toglie senza accorgersene: testata e valore hanno lo stesso allineamento (centrato) per ogni colonna che non sia di testo lungo, le
 * colonne di testo (Prodotto, Fornitore, Categoria) restano a sinistra insieme al loro nome, le testate vanno a capo, e sotto i 1440px
 * il respiro orizzontale si stringe.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const css = fs.readFileSync(path.join(__dirname, "..", "src", "cruscotto.html"), "utf8");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const blocco = (testa) => { const i = css.indexOf(testa); if (i < 0) return ""; let d = 0, k = css.indexOf("{", i); for (let j = k; j < css.length; j++) { if (css[j] === "{") d++; else if (css[j] === "}" && --d === 0) return css.slice(k, j + 1); } return ""; };

const desk = blocco("@media(min-width:861px){\n  /* In alto la tiene ferma");
ok(desk.length > 500, "il blocco delle tabelle da computer esiste");
ok(/table\.rsp th:not\(:first-child\),table\.rsp td:not\(:first-child\)\{text-align:center\}/.test(desk),
  "testata e valore di ogni colonna (tranne la prima) sono centrati allo stesso modo");
ok(/table\.rsp th\[data-lab="Fornitore"\],table\.rsp td\[data-lab="Fornitore"\],\s*table\.rsp th\[data-lab="Categoria"\],table\.rsp td\[data-lab="Categoria"\],\s*table\.rsp th\[data-lab="Prodotto"\],table\.rsp td\[data-lab="Prodotto"\]\{text-align:left\}/.test(desk),
  "le colonne di testo (Prodotto, Fornitore, Categoria) restano a sinistra, nome e valore insieme");
ok(/table\.rsp thead th\{padding:14px 8px;white-space:normal/.test(desk), "i nomi di colonna vanno a capo invece di allargare la tabella");
ok(/table\.rsp td \.sm\{text-align:center\}/.test(desk), "la riga piccola sotto un valore e' centrata come il valore");
ok(/\.nav-lato|app\.chiuso/.test(css), "il menu laterale c'e' ancora (le misure si fanno a menu aperto)");
const stretto = blocco("@media(min-width:861px) and (max-width:1440px){\n  table.rsp thead th");
ok(/padding:13px 5px/.test(stretto) && /font-size:14px/.test(stretto), "sotto i 1440px testate e celle si stringono, uguali in ogni sezione");
/* la tabella delle fatture ha gia' i suoi centrati (D-168): non si toccano */
ok(/\.ft-t th\[data-lab='IVA'\],\.ft-t td\.ft-ivc/.test(css), "IVA e Stato di Fatture restano centrati (D-168)");
console.log(ko ? "\n✗ " + ko + " su " + n + " falliti" : "\n✓ " + n + " controlli verdi");
process.exit(ko ? 1 : 0);
