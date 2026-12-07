/* node scripts/check_budget_evidenza.js
 * D-313: il server dice, per ogni centro con un limite, cosa resta DOPO l'ordine («il budget finisce», «oltre»); un utente con accesso limitato ad alcuni centri riceve `limitato`.
 * Nessun database. */
"use strict";
const assert = require("node:assert/strict");
const O = require("../api/_rotte/ordini.js");

const chiave = (f, d, u) => O.normForn(f) + "\u0000" + d + "\u0000" + String(u).trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
const prezzi = new Map([[chiave("Pescheria", "Orata", "KG"), 10]]);
const mk = (budget, gia) => ({ mese: "2026-12", budget, nomi: new Map([[1, "Cucina"], [2, "Bar"]]), gia, prezzi });
const riga = (reparto, q) => ({ reparto_id: reparto, descrizione: "Orata", fornitore: "Pescheria", unita: "kg", quantita: q });

/* limite 100, gia' ordinato 60, nuovo ordine 30 → restano 10 */
let e = O.effettoBudget(mk([{ reparto_id: 1, voce: "", importo: 100 }], [riga(1, 6)]), [riga(1, 3)]);
assert.equal(e.length, 1); assert.equal(e[0].dopo, 90); assert.equal(e[0].resta, 10); assert.equal(e[0].nome, "Cucina");
/* esattamente a zero: il budget finisce con questo ordine, ma non sfora */
e = O.effettoBudget(mk([{ reparto_id: 1, voce: "", importo: 100 }], [riga(1, 6)]), [riga(1, 4)]);
assert.equal(e[0].resta, 0, "a zero: finisce");
/* oltre il limite */
e = O.effettoBudget(mk([{ reparto_id: 1, voce: "", importo: 100 }], [riga(1, 6)]), [riga(1, 5)]);
assert.equal(e[0].resta, -10);
/* un centro senza limite, o non toccato dall'ordine, non compare; i limiti per prodotto (voce piena) non entrano qui */
e = O.effettoBudget(mk([{ reparto_id: 2, voce: "", importo: 50 }, { reparto_id: 1, voce: "p|" + O.normForn("Pescheria") + "|Orata|KG", importo: 1 }], []), [riga(1, 3)]);
assert.deepEqual(e, []);
/* due centri toccati: due righe */
e = O.effettoBudget(mk([{ reparto_id: 1, voce: "", importo: 100 }, { reparto_id: 2, voce: "", importo: 20 }], []), [riga(1, 1), riga(2, 1)]);
assert.deepEqual(e.map(x => [x.reparto, x.resta]), [[1, 90], [2, 10]]);
console.log("BUDGET EVIDENZA — OK");
