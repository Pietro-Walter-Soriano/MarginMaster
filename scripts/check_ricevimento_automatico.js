/* D-320: API reali con database finto e vista reale in jsdom. Nessuno scrive in produzione. */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const { JSDOM } = require("jsdom");
const A = require("../api/_lib/auth.js"), DB = require("../api/_lib/db.js"), AUD = require("../api/_lib/audit.js");
const ordini = require("../api/_rotte/ordini.js"), haccp = require("../api/_rotte/haccp_doc.js");
const Ric = require("../api/_lib/ricevimento.js");
const oggi = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
const ricevimenti = [], consegne = [], log = [];
let id = 0, fattureDaAbbinare = [], mostraFatture = false;
const ordine = { id: 7, stato: "aperto", fornitore: "Fornitore prova", testo: "" };
const tenant = "test";
const db = { async query(sql, p = []) {
  if (sql.includes("tenant_id=$1") || sql.includes("tenant_id = $1") || sql.startsWith("INSERT")) assert.equal(p[0], tenant);
  let rows = [];
  if (sql.startsWith("SELECT id, fornitore, stato, testo")) rows = [ordine];
  else if (sql.startsWith("SELECT id, reparto_id, descrizione, unita FROM ordine_riga")) rows = [{ id: 11, reparto_id: 1, descrizione: "Orata", unita: "kg" }, { id: 12, reparto_id: 2, descrizione: "Orata", unita: "kg" }];
  else if (/^SELECT (?:id, nome|nome) FROM (?:reparto|tenant)/.test(sql)) rows = [{ id: 1, nome: "Prova" }, { id: 2, nome: "Prova 2" }];
  else if (sql.startsWith("INSERT INTO consegna (")) { const c = { id: ++id, ordine_id: p[1], data: p[2], ddt: p[3] }; consegne.push(c); rows = [c]; }
  else if (sql.startsWith("INSERT INTO consegna_riga")) { assert.ok(p[7] > 0); }
  else if (sql.startsWith("UPDATE ricevimento SET consegna_id")) {
    const r = ricevimenti.find(r => r.ordine_id === p[1] && r.prodotto === p[2] && !r.consegna_id && r.id_sdi);
    if (r) { r.consegna_id = p[3]; rows = [r]; }
  } else if (sql.startsWith("INSERT INTO ricevimento")) {
    const consegna = sql.includes("ON CONFLICT (tenant_id, consegna_id, prodotto)");
    assert.match(sql, /true,'da_confermare'/);
    assert.doesNotMatch(sql, /\baddetto\b/);
    const r = { id: ++id, prodotto: p[1], fornitore: p[2], data_ricevimento: p[3], stato: "da_confermare", automatica: true, doc_regolari: true, addetto: null, trasporto: null,
      ...(consegna ? { tipo_merce: p[1], rif_documento: p[4], ordine_id: p[5], ordine_riga_id: p[6], consegna_id: p[7], controlli: JSON.parse(p[8]) }
        : { tipo_merce: p[4], lotto: p[5], rif_documento: p[6], ordine_id: p[7], ordine_riga_id: p[8], id_sdi: p[9], n_riga: p[10], controlli: JSON.parse(p[11]) }) };
    if (!ricevimenti.some(x => consegna ? x.consegna_id === r.consegna_id && x.prodotto === r.prodotto : x.ordine_id === r.ordine_id && x.prodotto === r.prodotto)) { ricevimenti.push(r); rows = [r]; }
  } else if (sql.startsWith("SELECT stato FROM ordine")) rows = [ordine];
  else if (sql.startsWith("SELECT upper(r.descrizione)")) rows = [{ ordinata: 10, arrivata: 2 }];
  else if (sql.startsWith("UPDATE ordine SET stato")) {}
  else if (sql.includes("UPDATE servizio_spesa s SET ricevuta_il")) {} // nessuna riga di festa in questo scenario
  else if (sql.startsWith("SELECT ordine_id FROM consegna WHERE")) rows = consegne.filter(c => c.id === p[1]);
  else if (sql.startsWith("SELECT c.ordine_id")) rows = consegne.filter(c => c.id === p[1]).map(c => ({ ...c, fornitore: ordine.fornitore }));
  else if (sql.startsWith("DELETE FROM consegna")) consegne.splice(consegne.findIndex(c => c.id === p[1]), 1);
  else if (sql.startsWith("WITH prima AS")) {
    rows = ricevimenti.filter(r => r.consegna_id === p[1] && r.stato !== "annullata").map(r => ({ ...r }));
    ricevimenti.filter(r => r.consegna_id === p[1]).forEach(r => { r.stato = "annullata"; });
  } else if (sql.startsWith("SELECT id FROM consegna WHERE")) rows = consegne.filter(c => c.id === p[1]);
  else if (sql.startsWith("SELECT o.id AS oid")) {
    assert.match(sql, /x\.ordine_id=o\.id AND x\.prodotto=rg\.descrizione/);
    rows = mostraFatture ? ["Orata", "Trota", "Detersivo"].filter(desc => !ricevimenti.some(r => r.ordine_id === 7 && r.prodotto === desc))
      .map((descrizione, i) => ({ oid: 7, rid: 50 + i, ofor: ordine.fornitore, inviato: oggi, descrizione })) : [];
  } else if (sql.startsWith("SELECT f.id_sdi")) rows = fattureDaAbbinare;
  else if (sql.startsWith("SELECT DISTINCT ON (r.descrizione, f.fornitore)")) rows = [{ descrizione: "Detersivo", categoria: "Materiali", fornitore: ordine.fornitore }];
  else if (sql.startsWith("SELECT id FROM ordine WHERE")) rows = [ordine];
  else if (sql.startsWith("SELECT count(*)::int AS n FROM ricevimento")) rows = [{ n: ricevimenti.filter(r => r.stato === "da_confermare").length }];
  else if (sql.startsWith("SELECT prodotto, stato, consegna_id FROM ricevimento") || (sql.includes("FROM ricevimento WHERE tenant_id=$1 AND id=$2 FOR UPDATE"))) rows = ricevimenti.filter(r => r.id === p[1]);
  else if (sql.startsWith("UPDATE ricevimento SET prodotto")) Object.assign(ricevimenti.find(r => r.id === p[1]), { trasporto: p[6], controlli: JSON.parse(p[7]), doc_regolari: p[8], addetto: p[12], stato: p[13] });
  else if (sql.includes("FROM ricevimento WHERE tenant_id = $1")) rows = ricevimenti.filter(r => r.stato !== "annullata");
  else if (/FROM (?:fornitore_contatto|ordini_impostazione|lista_riga|ordine|consegna_riga|classe_manuale|voce_creata)\b/.test(sql) || sql.includes("to_regclass('budget_ordini')")) {
    if (sql.includes("to_regclass")) rows = [{ ok: false }];
  } else assert.fail("Query inattesa: " + sql);
  return { rows };
} };
const sess = { utente: "test", livello: 1, locale: tenant, permessi: { ordini_consegna: true, tracciabilita_modifica: true } };
A.config = () => ({}); A.accesso = async () => ({ sess }); DB.pool = () => db;
DB.transazione = (p, fn) => fn(p); AUD.scrivi = async (cli, t, s, v) => log.push(v);
AUD.scriviMolte = async (cli, t, s, v) => log.push(...v);
async function api(rotta, body) {
  const res = { setHeader() {}, end(v) { this.j = JSON.parse(v); } };
  await (rotta === "ordini" ? ordini : haccp)({ method: body ? "POST" : "GET", body, url: "/api/" + rotta,
    headers: { "content-type": "application/json" } }, res);
  return { status: res.statusCode, j: res.j };
}
async function verificaVista(r) {
  const dom = new JSDOM("<!doctype html><div id='root'></div>", { runScripts: "outside-only", url: "https://meduza.test" });
  const w = dom.window, d = w.document; let stampa = "";
  w.fetch = async () => ({ status: 200, ok: true, json: async () => ({ ricevimenti: [r] }) });
  w.open = () => ({ document: { write: v => { stampa = v; }, close() {} }, focus() {} });
  try {
    w.eval(fs.readFileSync(path.join(__dirname, "../src/views_haccp_doc.js"), "utf8"));
    w.MEDUZA_HACCP_DOC.render(d.getElementById("root"));
    await new Promise(r => setImmediate(r));
    d.querySelector("[data-hd-apri]").click();
    assert.equal(d.querySelectorAll("[data-sn] [data-v='si'].on").length, 6);
    assert.equal(d.querySelector("[data-k='addetto']").value, "");
    assert.equal(d.querySelector("[data-hd-verificata]").checked, false);
    d.querySelector("[data-hd-stampa]").click(); assert.match(stampa, /BOZZA/);
    d.querySelector("[data-hd-x]").click();
    d.querySelector("[data-hd-tab='rintracciabilita']").click();
    await new Promise(r => setImmediate(r));
    assert.equal(d.querySelector("td[data-lab='Controllo']").textContent, "Da confermare");
    assert.equal(d.querySelector("td[data-lab='Documenti']").textContent, "—");
    d.querySelector("[data-hd-stampa-tutte]").click(); assert.match(stampa, /DA CONFERMARE/); assert.doesNotMatch(stampa, /CONFORME/);
  } finally { w.close(); }
}

(async () => {
  const arrivo = { azione: "consegna", ordine: 7, data: oggi, ddt: "TEST 01", righe: [
    { ordine_riga: 11, reparto: 1, quantita: 1 }, { ordine_riga: 12, reparto: 2, quantita: 1 }, { descrizione: "Mela", reparto: 1, quantita: 2, unita: "kg" },
    { descrizione: "Detersivo", reparto: 1, quantita: 2, unita: "pz" },
  ] };
  assert.equal((await api("ordini", arrivo)).status, 200);
  assert.deepEqual(ricevimenti.map(r => r.prodotto), ["Orata", "Mela"], "un prodotto per consegna anche su due centri");
  const r = ricevimenti[0], primo = { ...r };
  assert.equal(r.rif_documento, "DDT TEST 01");
  assert.deepEqual(r.controlli, JSON.parse(Ric.CONTROLLI_BOZZA));
  assert.equal(r.addetto, null); assert.equal(r.trasporto, null);
  await verificaVista(primo);
  assert.equal((await api("ordini", { ...arrivo, ddt: "TEST 02", righe: arrivo.righe.slice(0, 1) })).status, 200);
  assert.equal(ricevimenti.filter(r => r.prodotto === "Orata").length, 2, "nuova consegna parziale, nuova scheda");
  const conferma = { ...primo, azione: "ricevimento-salva", conferma: true, trasporto: "refrigerato" };
  assert.equal((await api("haccp_doc", conferma)).status, 400, "non si conferma un controllo senza addetto");
  assert.equal((await api("haccp_doc", { ...conferma, addetto: "Addetto prova", conferma: false })).status, 200);
  assert.equal(r.stato, "da_confermare");
  assert.equal((await api("haccp_doc", { ...conferma, addetto: "Addetto prova" })).status, 200);
  assert.equal(r.stato, "compilata");
  assert.equal((await api("ordini", { azione: "consegna-elimina", id: primo.consegna_id })).status, 200);
  assert.equal(r.stato, "annullata");
  assert.equal((await api("haccp_doc", { azione: "ricevimento-ripristina", id: r.id })).status, 409);
  mostraFatture = true;
  fattureDaAbbinare = ["Orata", "Trota", "Detersivo"].map((descrizione, i) => ({ id_sdi: "F" + i, n: 1, fornitore: ordine.fornitore, data: oggi, descrizione, categoria: i === 2 ? "Materiali" : "Pesce" }));
  assert.equal((await api("haccp_doc")).status, 200);
  assert.equal(ricevimenti.filter(r => r.prodotto === "Orata").length, 2);
  const trota = ricevimenti.find(r => r.prodotto === "Trota");
  assert.ok(trota && trota.id_sdi && trota.doc_regolari && !trota.addetto);
  assert.ok(!ricevimenti.some(r => r.prodotto === "Detersivo"));
  assert.equal((await api("ordini", { ...arrivo, righe: [{ descrizione: "Trota", reparto: 1, quantita: 2, unita: "kg" }] })).status, 200);
  assert.ok(trota.consegna_id); assert.equal(ricevimenti.filter(r => r.prodotto === "Trota").length, 1);
  assert.ok(log.some(v => v.entita === "ricevimento" && v.azione === "crea"));
  console.log("RICEVIMENTO AUTOMATICO OK — consegne parziali, fatture, default, conferma, annullamento e stampa");
})().catch(e => { console.error(e); process.exitCode = 1; });