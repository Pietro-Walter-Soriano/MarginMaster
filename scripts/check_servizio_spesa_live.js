/* D-323 — handler reale, DB finto: la spesa live non cancella le decisioni già prese. */
"use strict";
const assert = require("node:assert/strict");
const A = require("../api/_lib/auth.js"), DB = require("../api/_lib/db.js"), AUD = require("../api/_lib/audit.js");
const SV = require("../src/ordini_servizio.js"), handler = require("../api/_rotte/ordini_servizio.js");
const festa = { id: 8, ospiti: 11, ospiti_contratto: 11, stato: "confermata", data: "2026-12-14", titolo: "Prova",
  spesa_ospiti: 11, spesa_il: "2026-12-08", sala: { coperti: { terra: 10, mare: 0, baby: 1 } },
  menu: [{ distinta: 9, q: 0.5, um: "PORZ", tipo: "terra", pax: 2 }] };
const r = (descrizione, quantita) => ({ descrizione, quantita, fornitore: "Fornitore", unita: "kg", costo: quantita * 10, per: "Menù Terra" });
let lista = [{ ...r("Polpo", 0.4), id: 1 }, { ...r("Sale", 0.1), id: 2, manuale: true },
  { ...r("Pasta", 1), id: 3, in_ordini_il: "2026-12-08" }, { ...r("Pane", 0.7), id: 4, confermata: true }, { ...r("Da togliere", 1), id: 5 }];
const scritture = [];
let ultimo = 5;
const db = { async query(sql, p) {
  assert.equal(p[0], "test");
  let rows = [];
  if (sql.startsWith("SELECT pg_advisory_xact_lock")) rows = [];
  else if (sql.includes("FROM ordine_servizio")) rows = [festa];
  else if (sql.startsWith("SELECT id, descrizione") && sql.includes("FROM servizio_spesa")) rows = sql.includes("AND id = ANY") ? lista.filter(r => p[2].includes(r.id)) : lista;
  else if (sql.startsWith("UPDATE servizio_spesa SET quantita")) { Object.assign(lista.find(r => r.id === p[2]), { quantita: p[3], costo: p[4], per: p[5] }); scritture.push("modifica " + p[2]); }
  else if (sql.startsWith("INSERT INTO servizio_spesa")) { lista.push({ id: ++ultimo, descrizione: p[2], fornitore: p[3], unita: p[4], quantita: p[5], costo: p[6], per: p[7] }); scritture.push("crea " + ultimo); }
  else if (sql.startsWith("DELETE FROM servizio_spesa")) { lista = lista.filter(r => !p[2].includes(r.id)); scritture.push("togli " + p[2].join(",")); }
  else if (sql.startsWith("UPDATE ordine_servizio SET spesa_ospiti")) scritture.push("timestamp");
  else assert.fail(sql);
  return { rows };
} };
A.config = () => ({});
A.accesso = async () => ({ sess: { locale: "test", utente: "test", livello: 1, permessi: { servizio: true, servizio_spesa: true } } });
DB.pool = () => db; DB.transazione = (p, fn) => fn(p);
AUD.scrivi = async () => scritture.push("audit");
async function invoca(c) {
  const res = { setHeader() {}, end(s) { this.j = JSON.parse(s); } };
  await handler({ method: "POST", url: "/api/ordini_servizio", body: c, headers: { "content-type": "application/json" } }, res);
  return res;
}
(async () => {
  const corpo = { azione: "spesa-genera", id: 8, ospiti: 11, menu_firma: SV.firmaMenu(festa), righe: [r("Polpo", 0.55), r("Sale", 0.2), r("Pasta", 1.5), r("Pane", 0.7)] };
  assert.equal((await invoca(corpo)).statusCode, 200);
  assert.deepEqual(lista.map(x => [x.id, x.descrizione, x.quantita]), [[1, "Polpo", 0.55], [2, "Sale", 0.1], [3, "Pasta", 1], [4, "Pane", 0.7], [6, "Pasta", 0.5]]);
  assert.deepEqual(scritture, ["modifica 1", "crea 6", "togli 5", "timestamp", "audit"]);
  scritture.length = 0;
  assert.equal((await invoca(corpo)).statusCode, 200);
  assert.deepEqual(scritture, [], "un ricalcolo identico non scrive né cambia gli ID");
  const ordine = { azione: "spesa-ordini", id: 8, righe: [1], menu_firma: corpo.menu_firma };
  assert.equal((await invoca({ ...ordine, attese: [{ id: 1, quantita: 0.4, unita: "kg" }] })).statusCode, 409, "invio fermato se la quantità è cambiata");
  assert.equal((await invoca({ ...ordine, righe: [4] })).statusCode, 409, "non riordina il pane già comprato");
  const mancante = { ...r("Polpo", 0.001), per: "⚠ quantità mancante nella distinta" };
  assert.equal(SV.quantitaMancante(SV.validaSpesa([{ ...r("Polpo", 1), per: "x".repeat(300) }, mancante]).righe[0]), true);
  lista.push({ ...mancante, id: ++ultimo, costo: null, in_ordini_il: "2026-12-08" });
  const storico = ultimo;
  assert.equal((await invoca({ ...corpo, righe: [mancante] })).statusCode, 200);
  assert.equal(lista.find(x => x.id === 1).quantita, 0.001);
  assert.equal((await invoca(ordine)).statusCode, 409, "la riga aperta senza quantità non è inviabile");
  assert.equal((await invoca({ ...corpo, righe: [r("Polpo", 0.5)] })).statusCode, 200);
  assert.equal(lista.find(x => x.id === 1).quantita, 0.5, "il vecchio segnaposto non si sottrae dal fabbisogno");
  assert.equal(lista.find(x => x.id === storico).quantita, 0.001);
  assert.equal((await invoca({ ...corpo, righe: [] })).statusCode, 200);
  assert.deepEqual(lista.map(x => x.id), [2, 3, 4, storico], "menù vuoto: resta solo lo storico, non la spesa automatica vecchia");
  console.log("SPESA LIVE OK — ID stabili, quantità manuali, integrazioni e blocco invii obsoleti");
})().catch(err => { console.error(err); process.exitCode = 1; });