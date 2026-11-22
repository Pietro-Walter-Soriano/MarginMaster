#!/usr/bin/env node
/* MEDUZA · check_solo_x.js — le finestre si chiudono SOLO con la ✕ (22/11).
 *
 *   node scripts/check_solo_x.js      (legge i sorgenti: nessun DB, nessun browser)
 *
 * Walter, 22/11: «solo la X, non mettere mai anche "chiudi"». Il pulsante che chiude una finestra (scheda prodotto, scheda fornitore, nuovo fornitore/costo, Accessi, Stats e
 * scheda dello scontrino, foglio di servizio, anteprima etichetta, scheda di abbattimento…) e' una ✕ da sola, con «Chiudi» solo come suggerimento (title/aria-label). Una scritta
 * «Chiudi» o «✕ Chiudi» DENTRO il pulsante e' vietata: questo controllo legge il testo che si vede di ogni <button> che chiude e fallisce se contiene la parola.
 * «Annulla» e i pulsanti che NON chiudono una finestra (es. «Chiudi: il resto non arriva», che chiude un ordine; «Chiudi il dettaglio»; «Apri/Chiudi il gruppo») non sono toccati.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

/* i pulsanti di chiusura finestra, per id o per data-attributo: [file, come lo si riconosce] */
const CHIUSURE = [
  ["src/views3.js", "id='\" + K.id + \"-close'"],
  ["src/views_fornitori.js", "data-fo='chiudi'"],
  ["src/views_fornitori.js", "data-fo='nf-chiudi'"],
  ["src/views_accessi.js", "id='acc-m-chiudi'"],
  ["src/views_accessi.js", "id='acc-n-chiudi'"],
  ["src/views_accessi.js", "id='acc-pp-chiudi'"],
  ["src/views_scontrini.js", "data-sc='chiudi'"],
  ["src/views_scontrini.js", "data-st='chiudi'"],
  ["src/views_tracciabilita.js", "id='b-chiudi'"],
  ["src/views_tracciabilita.js", "id='ab-chiudi'"],
  ["src/views_servizio.js", "parent.postMessage(\\\"chiudi-foglio\\\""],
];
/* il testo che si vede di UN <button> che contiene il marcatore: da dopo il `>` che chiude il tag fino a `</button>` */
function testoVisibile(src, marcatore) {
  const i = src.indexOf(marcatore);
  if (i < 0) return null;
  const apri = src.indexOf(">", i + marcatore.length);
  const chiudi = src.indexOf("</button>", apri);
  if (apri < 0 || chiudi < 0) return null;
  return src.slice(apri + 1, chiudi);
}
const senzaBarre = s => s.split(String.fromCharCode(92)).join("");
for (const [file, marcatore] of CHIUSURE) {
  const src = fs.readFileSync(path.join(ROOT, file), "utf8");
  const t = testoVisibile(src, marcatore);
  ok(t !== null, file + " · il pulsante «" + senzaBarre(marcatore) + "» c'e'");
  if (t === null) continue;
  const visibile = t.replace(/<[^>]*>/g, "").trim();
  ok(visibile === "✕", file + " · «" + senzaBarre(marcatore) + "» mostra solo ✕ (mostra «" + visibile + "»)");
  ok(/aria-label=|title=/.test(src.slice(src.indexOf(marcatore) - 20, src.indexOf("</button>", src.indexOf(marcatore)))), file + " · …e «Chiudi» resta come suggerimento per chi non vede");
}
console.log(ko ? "\nSOLO-X KO — " + ko + "/" + n : "\nSOLO-X OK — " + n + " asserzioni");
process.exit(ko ? 1 : 0);
