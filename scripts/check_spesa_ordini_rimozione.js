/* D-338 — passaggio e rimozione attraverso le due API reali, con dati sintetici. */
"use strict";
const assert = require("node:assert/strict");
const A = require("../api/_lib/auth.js"), DB = require("../api/_lib/db.js"), AUD = require("../api/_lib/audit.js");
const servizio = require("../api/_rotte/ordini_servizio.js"), ordini = require("../api/_rotte/ordini.js");
const RIC = require("../api/_lib/ricevimento.js");
const festa = id => ({ id, titolo: "Festa " + id, data: "2026-12-09", stato: "confermata", ospiti: 20, ospiti_contratto: 20, spesa_ospiti: 20, menu: [] });
const spesa = (id, servizio_id, descrizione, quantita, extra = {}) => ({ id, servizio_id, descrizione, quantita, fornitore: "ACME", unita: "kg", costo: 10, ...extra });
const ts = "2026-12-09T14:00:00Z";
let sess, origine, lista, bozze, righe, consegne, arrivi, prossimo;
function azzera() {
  sess = { livello: 1, fonte: "db", locale: "meduza", utente: "test", permessi: { servizio: true, servizio_spesa: true, ordini_crea: true, ordini_consegna: true } };
  origine = [spesa(1, 8, "Polpo", 2, { manuale: true }), spesa(2, 9, "Polpo", 3), spesa(3, 9, "Pane", 1), spesa(4, 8, "Polpo", 9, { in_ordini_il: ts })];
  lista = []; bozze = []; righe = []; consegne = []; arrivi = []; prossimo = 50;
}
const consegnata = (r, stessoCentro) => arrivi.filter(x => x.ordine_riga_id === r.id && (!stessoCentro || x.reparto_id === r.reparto_id)
  && consegne.some(c => c.id === x.consegna_id && c.ordine_id === r.ordine_id));
const db = { async query(sql, p) {
  const match = re => re.test(sql);
  if (p?.length) assert.equal(p[0], "meduza", "le operazioni sono tutte nel tenant della sessione");
  let rows = [], rowCount = 0;
  if (sql.startsWith("SELECT pg_advisory_xact_lock")) assert.deepEqual(p, ["meduza"]);
  else if (sql.includes("FROM ordine_servizio")) {
    if (p.length > 1) rows = [festa(p[1])];
    else {
      assert.match(sql, /s\.confermata OR s\.ricevuta_il IS NOT NULL/);
      rows = [8, 9].map(id => {
        const comprate = origine.filter(x => x.servizio_id === id && (x.confermata || x.ricevuta_il));
        return { ...festa(id), n_confermate: comprate.length, speso: comprate.reduce((n, x) => n + x.costo, 0) };
      });
    }
  }
  else if (match(/^SELECT id, descrizione.*FROM servizio_spesa/s)) rows = origine.filter(x => x.servizio_id === p[1] && (!p[2] || p[2].includes(x.id)));
  else if (sql.startsWith("UPDATE servizio_spesa SET in_ordini_il=")) {
    for (const x of origine) if (p[1].includes(x.id)) {
      if (sql.includes("in_ordini_il=NULL") && !x.in_ordini_il) continue;
      x.in_ordini_il = sql.includes("in_ordini_il=NULL") ? null : ts;
      x.in_ordini_da = x.in_ordini_il ? p[2] : null;
      rowCount++;
    }
  } else if (sql.includes("UPDATE servizio_spesa s SET ricevuta_il")) {
    assert.match(sql, /GREATEST\(r\.quantita, q\.necessaria\)/);
    assert.match(sql, /cr\.ordine_riga_id=r\.id AND cr\.reparto_id=r\.reparto_id/);
    for (const r of righe.filter(x => x.ordine_id === p[1])) {
      const associate = origine.filter(x => x.in_ordini_il && r.servizio_spesa_ids.includes(x.id));
      const merce = consegnata(r, true), q = merce.reduce((n, x) => n + x.quantita, 0);
      const completa = associate.every(x => x.unita.trim().toLowerCase() === r.unita.trim().toLowerCase())
        && q >= Math.max(r.quantita, associate.reduce((n, x) => n + x.quantita, 0));
      for (const s of associate) s.ricevuta_il = completa ? merce.map(x => consegne.find(c => c.id === x.consegna_id).data).sort().at(-1) : null;
    }
  } else if (sql.includes("FROM reparto_accesso")) rows = [{ reparto_id: 11 }];
  else if (sql.includes("FROM reparto WHERE")) rows = [{ id: 7, nome: "Feste private", attivo: true }, { id: 11, nome: "Altro centro" }];
  else if (sql.includes("FROM permesso_scarico") || sql.includes("FROM fornitore_contatto") || sql.includes("FROM ordini_impostazione")) rows = [];
  else if (sql.includes("FROM tenant")) rows = [{ nome: "Meduza" }];
  else if (sql.startsWith("SELECT count(*)::int AS n FROM lista_riga")) rows = [{ n: lista.length }];
  else if (sql.startsWith("SELECT id, quantita, unita, nota FROM lista_riga")) rows = lista.filter(x => x.reparto_id === p[1] && x.descrizione === p[2] && x.fornitore === p[3]);
  else if (sql.startsWith("SELECT reparto_id FROM lista_riga")) rows = lista.filter(x => x.id === p[1]);
  else if (sql.startsWith("SELECT l.descrizione")) rows = lista.filter(x => x.id === p[1]).map(x => ({ ...x, nome: "Feste private" }));
  else if (sql.startsWith("SELECT id, reparto_id") && sql.includes("FROM lista_riga")) rows = lista;
  else if (sql.startsWith("INSERT INTO lista_riga")) {
    assert.match(sql, /servizio_spesa_ids.*ARRAY\[\$9::bigint\]/);
    const [, reparto_id, descrizione, fornitore, unita, quantita, nota, , idOrigine] = p;
    lista.push({ id: ++prossimo, reparto_id, descrizione, fornitore, unita, quantita, nota, servizio_spesa_ids: [idOrigine] });
  } else if (sql.startsWith("UPDATE lista_riga SET quantita=")) {
    assert.match(sql, /array_append\(servizio_spesa_ids,\$7::bigint\)/);
    const l = lista.find(x => x.id === p[1]); l.quantita = p[2]; l.nota = p[4]; l.servizio_spesa_ids.push(p[6]);
  } else if (sql.startsWith("DELETE FROM lista_riga")) lista = lista.filter(x => ![p[1]].flat().includes(x.id));
  else if (sql.includes("to_regclass('budget_ordini')")) rows = [{ ok: false }];
  else if (sql.includes("FROM riga r JOIN fattura f")) rows = [];
  else if (sql.includes("extract(year")) rows = [{ a: 2026 }];
  else if (sql.includes("max(numero)")) rows = [{ n: prossimo + 1 }];
  else if (sql.startsWith("SELECT id FROM ordine ")) rows = bozze;
  else if (sql.startsWith("INSERT INTO ordine (")) {
    const o = { id: ++prossimo, fornitore: p[3], testo: p[4], stato: "aperto", creato: ts }; bozze.push(o); rows = [o];
  } else if (sql.startsWith("INSERT INTO ordine_riga")) {
    assert.match(sql, /l\.servizio_spesa_ids/);
    righe.push(...lista.filter(x => p[2].includes(x.id)).map(x => ({ ...x, id: ++prossimo, ordine_id: p[1] })));
  } else if (sql.includes("FROM ordine_riga WHERE") && sql.includes("ANY(")) rows = righe.filter(x => p[1].includes(x.ordine_id));
  else if (sql.startsWith("SELECT ordine_id FROM ordine_riga")) rows = righe.filter(x => x.id === p[1]);
  else if (sql.startsWith("SELECT descrizione, quantita, servizio_spesa_ids FROM ordine_riga")) rows = righe.filter(x => x.id === p[1] && x.ordine_id === p[2]);
  else if (sql.startsWith("SELECT servizio_spesa_ids FROM ordine_riga")) rows = righe.filter(x => x.ordine_id === p[1]);
  else if (sql.startsWith("SELECT count(*)::int AS n FROM ordine_riga")) rows = [{ n: righe.filter(x => x.ordine_id === p[1]).length }];
  else if (sql.startsWith("SELECT id, reparto_id, descrizione, unita FROM ordine_riga")) rows = righe.filter(x => x.ordine_id === p[1]);
  else if (sql.startsWith("SELECT upper(r.descrizione)")) rows = righe.filter(x => x.ordine_id === p[1]).map(x => ({ ordinata: x.quantita, arrivata: consegnata(x, false).reduce((n, r) => n + r.quantita, 0) }));
  else if (sql.startsWith("SELECT stato FROM ordine")) rows = bozze.filter(x => x.id === p[1]);
  else if (sql.startsWith("UPDATE ordine SET stato=")) bozze.find(x => x.id === p[1]).stato = p[2];
  else if (sql.startsWith("INSERT INTO consegna (")) { const c = { id: ++prossimo, ordine_id: p[1], data: p[2] }; consegne.push(c); rows = [c]; }
  else if (sql.startsWith("INSERT INTO consegna_riga")) arrivi.push({ consegna_id: p[1], ordine_riga_id: p[2], reparto_id: p[3], quantita: p[7] });
  else if (sql.startsWith("SELECT ordine_id FROM consegna WHERE") || sql.startsWith("SELECT c.ordine_id,")) rows = consegne.filter(x => x.id === p[1]).map(x => ({ ...x, fornitore: "ACME" }));
  else if (sql.startsWith("DELETE FROM consegna WHERE")) { consegne = consegne.filter(x => x.id !== p[1]); arrivi = arrivi.filter(x => x.consegna_id !== p[1]); }
  else if (sql.startsWith("SELECT 1 FROM consegna WHERE")) rows = consegne.filter(x => x.ordine_id === p[1]);
  else if (sql.startsWith("SELECT count(*)::int AS n FROM consegna")) rows = [{ n: consegne.filter(x => x.ordine_id === p[1]).length }];
  else if (sql.includes("FROM consegna")) rows = [];
  else if (sql.includes("FROM ordine") && sql.includes("stato IN ('aperto','parziale')")) rows = bozze;
  else if (sql.includes("FROM ordine") && sql.includes("stato IN ('consegnato','chiuso')")) rows = [];
  else if (sql.startsWith("SELECT id, fornitore, stato, testo, inviato_il FROM ordine")) rows = bozze.filter(x => x.id === p[1]);
  else if (sql.startsWith("UPDATE ordine SET inviato_il=")) bozze.find(x => x.id === p[1]).inviato_il = ts;
  else if (sql.startsWith("DELETE FROM ordine_riga")) righe = righe.filter(x => x.id !== p[1]);
  else if (sql.startsWith("DELETE FROM ordine WHERE")) { bozze = bozze.filter(x => x.id !== p[1]); righe = righe.filter(x => x.ordine_id !== p[1]); }
  else assert.fail("Query inattesa: " + sql);
  return { rows, rowCount };
} };
A.config = () => ({}); A.accesso = async () => ({ sess }); DB.pool = () => db;
DB.transazione = (p, fn) => fn(db); AUD.scrivi = async () => {};
RIC.daConsegna = RIC.annullaConsegna = async () => {}; // collaudo HACCP separato

async function chiama(handler, url, body, stato = 200) {
  const res = { setHeader() {}, end(data) { this.j = JSON.parse(data); } };
  await handler({ method: body ? "POST" : "GET", url, body, headers: { "content-type": "application/json" } }, res);
  assert.equal(res.statusCode, stato, JSON.stringify(res.j));
  return res.j;
}
const passa = (id, ...righe) => chiama(servizio, "/api/ordini_servizio", { azione: "spesa-ordini", id, righe });
const spesaLive = id => chiama(servizio, "/api/ordini_servizio?id=" + id);
const azione = (azione, opzioni, stato) => chiama(ordini, "/api/ordini", { azione, ...opzioni }, stato);
const crea = () => azione("ordine-crea", { fornitore: "ACME" });
const bloccato = id => !!origine.find(r => r.id === id).in_ordini_il;

(async () => {
  azzera();
  await passa(8, 1); await passa(9, 2, 3);
  const polpo = lista.find(x => x.descrizione === "Polpo");
  assert.deepEqual([polpo.quantita, polpo.servizio_spesa_ids], [5, [1, 2]]);
  sess.livello = 2;
  await azione("riga-togli", { id: polpo.id }, 403);
  assert.ok(bloccato(1)); sess.livello = 1;
  assert.equal((await azione("riga-togli", { id: polpo.id })).spesa_liberata, 2);
  const recuperato = (await spesaLive(8)).spesa.righe.find(x => x.id === 1);
  assert.deepEqual([recuperato.in_ordini_il, recuperato.in_ordini_da, recuperato.manuale, recuperato.quantita], [null, null, true, 2]);
  assert.deepEqual([bloccato(1), bloccato(2), bloccato(3), bloccato(4)], [false, false, true, true]);
  assert.equal((await passa(8, 1)).esito.inviate, 1, "il prodotto rimosso si rimanda senza duplicare quantità");
  assert.equal(lista.find(x => x.descrizione === "Polpo").quantita, 2);
  const { ordine_id } = await crea();
  assert.equal(lista.length, 0);
  assert.ok(bloccato(1), "creare la bozza non sblocca la spesa");
  const rigaPolpo = righe.find(x => x.descrizione === "Polpo");
  assert.equal((await azione("ordine-riga", { id: rigaPolpo.id, togli: true })).spesa_liberata, 1);
  assert.deepEqual([bloccato(1), bloccato(3)], [false, true]);
  assert.equal((await azione("ordine-elimina", { id: ordine_id })).spesa_liberata, 1);
  assert.equal(bloccato(3), false);
  await passa(9, 3);
  origine.find(r => r.id === 3).confermata = true;
  assert.equal((await azione("riga-modifica", { id: lista[0].id, quantita: 0 })).spesa_liberata, 1);
  const comprato = (await spesaLive(9)).spesa.righe.find(x => x.id === 3);
  assert.equal(comprato.in_ordini_il, null);
  assert.equal(comprato.confermata, true, "la cancellazione non annulla il flag Comprato");
  await chiama(servizio, "/api/ordini_servizio", { azione: "spesa-ordini", id: 9, righe: [3] }, 409);
  origine.find(r => r.id === 3).confermata = false;
  await passa(9, 3);
  const inviato = (await crea()).ordine_id;
  consegne.push({ ordine_id: inviato });
  await azione("ordine-riga", { id: righe[0].id, togli: true }, 409);
  await azione("ordine-elimina", { id: inviato }, 409);
  consegne.length = 0;
  await azione("ordine-inviato", { id: inviato, inviato: true });
  await azione("ordine-riga", { id: righe[0].id, togli: true }, 409);
  assert.equal((await azione("ordine-elimina", { id: inviato })).spesa_liberata, undefined);
  assert.deepEqual([bloccato(3), bloccato(4)], [true, true]);

  azzera();
  await passa(8, 1); await passa(9, 2, 3);
  const acquisto = (await crea()).ordine_id;
  const polpoId = righe.find(x => x.descrizione === "Polpo").id;
  const arrivo = async (quantita, reparto = 7) => {
    await azione("consegna", { ordine: acquisto, righe: [{ ordine_riga: polpoId, reparto, quantita }] });
    return consegne.at(-1).id;
  };
  const letta = async (festa, id) => (await spesaLive(festa)).spesa.righe.find(x => x.id === id);
  await arrivo(5, 11);
  assert.equal((await letta(8, 1)).confermata, false, "la quota arrivata a un altro centro non spunta la festa");
  await arrivo(2);
  assert.equal((await letta(8, 1)).confermata, false, "non si attribuisce una consegna parziale a una festa arbitraria");
  origine.find(x => x.id === 2).confermata = true;
  const completa = await arrivo(3);
  for (const [f, id] of [[8, 1], [9, 2]]) {
    const j = await spesaLive(f), r = j.spesa.righe.find(x => x.id === id);
    assert.equal(r.confermata, true);
    assert.match(r.ricevuta_il, /^20\d{2}-\d{2}-\d{2}$/);
    assert.deepEqual(j.ordini.filter(x => x.id === f).map(x => x.n_confermate), [1]);
    assert.equal(j.ordini.find(x => x.id === f).speso, undefined, "Ordini di servizio Meduza non espone gli importi");
    assert.equal(r.costo, undefined, "il costo della riga resta nella vista economica");
  }
  assert.equal((await letta(9, 3)).confermata, false, "non spunta gli altri prodotti dell'ordine");
  assert.equal((await letta(8, 4)).confermata, false, "non spunta una vecchia riga senza collegamento");
  await azione("consegna-elimina", { id: completa });
  assert.deepEqual([(await letta(8, 1)).confermata, (await letta(9, 2)).confermata, (await letta(9, 2)).ricevuta_il], [false, true, null]);
  console.log("SPESA ORDINI OK — rimozione, reinvio, consegne complete/parziali e spunte manuali conservate");
})().catch(err => { console.error(err); process.exitCode = 1; });