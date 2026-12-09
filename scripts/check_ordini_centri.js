/* D-319: handler reale, DB finto; nessun ordine o messaggio in produzione. */
"use strict";
const assert = require("node:assert/strict");
const ordini = require("../api/_rotte/ordini.js");
const A = require("../api/_lib/auth.js"), DB = require("../api/_lib/db.js"), AUD = require("../api/_lib/audit.js");

const prodotto = (id, reparto_id, descrizione, in_prep = true) => ({ id, reparto_id, descrizione, in_prep,
  fornitore: id === 12 ? "Acme S.R.L." : "ACME SRL", unita: "kg", quantita: 1 });
const listaIniziale = [prodotto(11, 1, "Orata"), prodotto(12, 3, "Pane"), prodotto(13, 2, "Merce riservata"), prodotto(14, 1, "Non in preparazione", false)];
const reparti = [{ id: 1, nome: "Cucina" }, { id: 2, nome: "Bar" }, { id: 3, nome: "Sala" }];
const testa = (id, testo = "") => ({ id, anno: 2026, numero: id, fornitore: "ACME SRL", stato: "aperto", creato: "2026-12-07", testo });
const budget = (cucina = 100) => [1, 2, 3].map(reparto_id => ({ reparto_id, mese: "2026-12", voce: "", importo: reparto_id === 2 ? 0 : reparto_id === 1 ? cucina : 100 }));

function ambiente({ scarico = false, soglia = 100, livello = 2, puo = true } = {}) {
  let lista = [...listaIniziale], id = 90;
  const registrati = [testa(80, "Messaggio con merce riservata"), testa(81, "Solo merce riservata")];
  const righe = [{ ...lista[0], ordine_id: 80 }, { ...lista[2], ordine_id: 80 }, { ...lista[2], ordine_id: 81 }];
  const scritture = [];
  const db = { async query(sql, p) {
    if (sql.includes("tenant_id=$1") || sql.includes("tenant_id = $1")) assert.equal(p[0], "meduza", "tenant scelto dalla sessione");
    let out;
    if (sql.startsWith("SELECT pg_advisory_xact_lock")) { assert.deepEqual(p, ["meduza"]); out = []; }
    else if (sql.includes("FROM reparto_accesso")) out = [{ reparto_id: 1 }, { reparto_id: 3 }];
    else if (sql.includes("FROM permesso_scarico")) out = scarico ? [{}] : [];
    else if (sql.includes("FROM tenant")) out = [{ nome: "Meduza" }];
    else if (sql.includes("FROM fornitore_contatto") || sql.includes("FROM ordini_impostazione") || sql.includes("FROM consegna")) out = [];
    else if (sql.startsWith("SELECT DISTINCT reparto_id FROM ordine_riga")) out = righe.filter(r => r.ordine_id === p[1]);
    else if (sql.includes("FROM ordine_riga WHERE") && sql.includes("ANY(")) out = righe.filter(r => p[1].includes(r.ordine_id));
    else if (sql.startsWith("SELECT id, fornitore, stato, testo, inviato_il FROM ordine")) out = registrati.filter(o => o.id === p[1]);
    else if (sql.includes("FROM ordine") && sql.includes("stato IN ('aperto','parziale')")) out = registrati;
    else if (sql.includes("FROM ordine") && sql.includes("stato IN ('consegnato','chiuso')")) out = [];
    else if (sql.includes("FROM ordine_riga r JOIN ordine o")) out = [];
    else if (sql.startsWith("SELECT") && sql.includes("FROM lista_riga")) out = lista;
    else if (sql.includes("to_regclass('budget_ordini')")) out = [{ ok: true }];
    else if (sql.includes("FROM budget_ordini")) out = sql.includes("voce <> ''") ? [] : budget(soglia);
    else if (sql.includes("FROM reparto WHERE")) out = reparti;
    else if (sql.includes("FROM riga r JOIN fattura f")) out = listaIniziale.map(r => ({ ...r, prezzo_unitario: 10 }));
    else if (sql.includes("extract(year")) out = [{ a: 2026 }];
    else if (sql.includes("max(numero)")) out = [{ n: id + 1 }];
    else if (sql.startsWith("SELECT id FROM ordine")) out = registrati;
    else if (sql.startsWith("INSERT INTO ordine (")) { const o = { ...testa(++id, p[4]), fornitore: p[3] }; registrati.push(o); out = [o]; scritture.push("crea"); }
    else if (sql.startsWith("INSERT INTO ordine_riga")) { righe.push(...lista.filter(r => p[2].includes(r.id)).map(r => ({ ...r, ordine_id: p[1] }))); out = []; }
    else if (sql.startsWith("DELETE FROM lista_riga")) { lista = lista.filter(r => !p[1].includes(r.id)); out = []; }
    else if (sql.startsWith("UPDATE ordine SET testo=")) { registrati.find(o => o.id === p[1]).testo = p[2]; out = []; scritture.push("testo"); }
    else if (sql.startsWith("UPDATE ordine SET inviato_il=")) { registrati.find(o => o.id === p[1]).inviato_il = "2026-12-07"; out = []; scritture.push("inviato"); }
    else assert.fail("Query inattesa: " + sql);
    return { rows: out };
  } };
  const sess = { utente: "prova", locale: "meduza", livello, permessi: { ordini_crea: puo, ordini_consegna: true } };
  A.config = () => ({}); A.accesso = async () => ({ sess }); DB.pool = () => db;
  DB.transazione = (p, fn) => fn(db); AUD.scrivi = async () => {};
  return { scritture, lista: () => lista.map(r => r.id), async chiama(body) {
    const res = { setHeader() {}, end(data) { this.data = JSON.parse(data); } };
    await ordini({ method: body ? "POST" : "GET", body, url: "/api/ordini", headers: { "content-type": "application/json" } }, res);
    return { status: res.statusCode, j: res.data };
  } };
}

(async () => {
  const crea = { azione: "ordine-crea", fornitore: "ACME", solo_preparati: true, centri: [2] };
  let a = ambiente();
  let r = await a.chiama();
  assert.equal(r.status, 200);
  assert.deepEqual(r.j.centri_ordine, [1, 3]);
  assert.deepEqual(r.j.lista.map(x => x.id), [11, 12, 14]);
  assert.deepEqual(r.j.budget.anteprima[0].ids, [11, 12]);
  assert.equal(r.j.budget.anteprima[0].valore, 20);
  assert.deepEqual(r.j.budget.anteprima[0].sforo, [], "il budget del centro escluso non blocca l’ordine");
  assert.deepEqual(r.j.budget.anteprima[0].effetto.map(x => x.reparto), [1, 3]);
  assert.deepEqual(r.j.ordini.map(o => [o.id, o.gestibile, o.testo]), [[80, false, ""]]);
  assert.equal((await a.chiama({ azione: "ordine-testo", id: 80, testo: "no" })).status, 403);
  assert.equal((await a.chiama({ azione: "ordine-inviato", id: 81, inviato: true })).status, 403);
  r = await a.chiama(crea);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const nuovo = r.j.ordini.find(o => o.id === r.j.ordine_id);
  assert.ok(nuovo.gestibile);
  assert.deepEqual(nuovo.righe.map(x => [x.reparto, x.descrizione]), [[1, "Orata"], [3, "Pane"]]);
  assert.deepEqual(a.lista(), [13, 14]);
  assert.equal((await a.chiama({ azione: "ordine-testo", id: nuovo.id, testo: "Orata e pane" })).status, 200);
  assert.equal((await a.chiama({ azione: "ordine-inviato", id: nuovo.id, inviato: true })).status, 200);
  assert.deepEqual(a.scritture, ["crea", "testo", "inviato"]);

  a = ambiente({ scarico: true });
  r = await a.chiama(); assert.equal(r.j.scarico, true);
  assert.ok(r.j.ordini.find(o => o.id === 81), "Scarico vede tutti gli ordini");
  assert.deepEqual(r.j.lista.map(x => x.id), [11, 12, 14], "Scarico non amplia gli acquisti");
  r = await a.chiama({ ...crea, solo_preparati: false });
  assert.equal(r.status, 200); assert.deepEqual(a.lista(), [13]);
  assert.equal(r.j.scarico, true, "lo stato dopo il salvataggio conserva Scarico");

  a = ambiente({ soglia: 5 });
  r = await a.chiama(crea); assert.equal(r.status, 409); assert.deepEqual(r.j.sforo.map(x => x.reparto), [1]);
  assert.equal((await a.chiama({ ...crea, forza: true })).status, 403);
  assert.deepEqual(a.lista(), [11, 12, 13, 14]);
  assert.deepEqual(a.scritture, []);
  a = ambiente({ livello: 3 });
  assert.equal((await a.chiama()).j.budget, null);
  assert.equal((await a.chiama(crea)).status, 200, "il permesso vale anche per il livello 3");
  assert.equal((await ambiente({ puo: false }).chiama(crea)).status, 403);
  console.log("ORDINI CENTRI OK — ambito lista, budget, creazione e invio; Scarico non amplia gli acquisti");
})().catch(e => { console.error(e); process.exitCode = 1; });