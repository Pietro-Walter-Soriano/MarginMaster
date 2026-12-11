/* D-356 — API reale e browser sintetico: separazione operativa/economica, permessi e salvataggio. */
"use strict";
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { JSDOM } = require("jsdom");
const A = require("../api/_lib/auth.js"), DB = require("../api/_lib/db.js"), AUD = require("../api/_lib/audit.js");
const handler = require("../api/_rotte/ordini_servizio.js");
const menu = [{ nome: "Risotto", sez: "Primi", q: 1, um: "PORZ", tipo: "terra" }];
let festa = { id: 9, data: "2026-12-10", titolo: "Festa prova", cliente: "Cliente prova", stato: "svolta",
  ospiti_contratto: 50, ospiti: 50, prezzo_persona: 50, acconto: 500, menu, nota: "Nota cucina", n_righe: 1, n_confermate: 1,
  n_senza_costo: 0, n_senza_prezzo: 0, n_in_ordini: 0, speso: 300, lista_tot: 400, extra: [{ descrizione: "Extra prova", importo: 30 }],
  sala: { tavoli: 5, coperti: { terra: 50 }, allestimento: { fiori: "Fiori prova" }, riservati: { festeggiato: "Nome prova", acconto_modalita: "Bonifico" } } };
const sessione = { locale: "meduza", livello: 1, fonte: "db", utente: "prova", permessi: { cassa: true, servizio: true, accessi: true, servizio_spesa: true, servizio_modifica: true } };
let sess = sessione, scritture = 0;
const db = { async query(sql, p) {
  assert.equal(p[0], sess.locale);
  if (sql.includes("FROM ordine_servizio")) return { rows: [festa] };
  if (sql.includes("FROM servizio_spesa")) return { rows: [{ id: 1, descrizione: "Riso", quantita: 5, costo: 300, confermata: true }] };
  if (sql.startsWith("UPDATE ordine_servizio SET prezzo_persona")) {
    scritture++;
    festa = { ...festa, prezzo_persona: p[2], acconto: p[3], sala: JSON.parse(p[4]), extra: JSON.parse(p[5]) };
    return { rows: [] };
  }
  if (sql.startsWith("UPDATE ordine_servizio SET data")) {
    scritture++;
    festa = { ...festa, titolo: p[3], prezzo_persona: p[8], acconto: p[15], sala: JSON.parse(p[16]) };
    return { rows: [] };
  }
  assert.fail(sql);
} };
A.config = () => ({});
A.accesso = async (_req, _cfg, perm) => sess.permessi[perm] ? { sess } : { codice: 403, errore: "Negato" };
DB.pool = () => db;
DB.transazione = (p, fn) => fn(p);
AUD.scrivi = async () => {};
async function richiesta(url, body) {
  const res = { setHeader() {}, end(s) { this.j = JSON.parse(s); } };
  await handler({ url, method: body ? "POST" : "GET", headers: { "content-type": "application/json" }, body }, res);
  return res;
}
const base = "/api/ordini_servizio", eco = base + "?economia=1";

(async () => {
  const op = (await richiesta(base + "?id=9")).j;
  assert.equal(op.puo.economia, false);
  assert.equal(op.spesa.righe[0].descrizione, "Riso");
  assert.doesNotMatch(JSON.stringify(op), /"costo"|"speso"|prezzo_persona|acconto|Extra prova|Bonifico/);
  const apertura = await richiesta(eco);
  assert.equal(apertura.statusCode, 200);
  assert.equal(apertura.j.ordini[0].prezzo_persona, 50);
  assert.equal((await richiesta(base, { azione: "salva-economia", id: 9 })).statusCode, 403);
  assert.equal((await richiesta(eco, { azione: "ordine-elimina", id: 9 })).statusCode, 403);
  assert.equal((await richiesta(base, { azione: "spesa-extra", id: 9 })).statusCode, 403);
  for (const s of [{ ...sessione, livello: 2 }, { ...sessione, fonte: "chat" }, { ...sessione, locale: "tuka" }]) {
    sess = s; assert.equal((await richiesta(eco)).statusCode, 403);
  }
  sess = sessione;
  assert.equal(scritture, 0);
  const aggiornato = await richiesta(base, { ...festa, azione: "ordine", titolo: "Titolo operativo", prezzo_persona: 1, acconto: 1, sala: { ...festa.sala, prezzi: { terra: 1 }, riservati: { festeggiato: "Nome prova", acconto_modalita: "Non autorizzato" } } });
  assert.equal(aggiornato.statusCode, 200, JSON.stringify(aggiornato.j));
  assert.equal(festa.prezzo_persona, 50);
  assert.equal(festa.acconto, 500);
  assert.equal(festa.sala.riservati.acconto_modalita, "Bonifico");
  const { window: w } = new JSDOM("<section id='s-centri-ricavo' class='on'><div id='feste-host'></div></section>", { runScripts: "outside-only", url: "https://meduza.test" });
  try {
    const d = w.document, el = s => d.querySelector(s), tick = () => new Promise(r => setImmediate(r));
    const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    w.MEDUZA_SESSIONE = sessione;
    w.MEDUZA = { esc, escA: esc, num: String, eur: n => n.toFixed(2), dIT: String, puo: k => !!sessione.permessi[k] };
    w.fetch = async (url, opt) => {
      assert.equal(url, eco);
      const r = await richiesta(url, opt?.body && JSON.parse(opt.body));
      return { ok: r.statusCode === 200, status: r.statusCode, json: async () => r.j };
    };
    for (const f of ["ordini_servizio", "views_servizio"]) w.eval(fs.readFileSync(path.join(__dirname, `../src/${f}.js`), "utf8"));
    w.MEDUZA_FESTE_RICAVI.monta(el("#feste-host")); await tick();
    assert.match(el("#cr-feste").textContent, /non vengono sommati alla cassa/);
    el("[data-cr-festa=apri]").click();
    assert.match(el(".cr-festa-dettaglio").textContent, /Titolo operativo.*2500.00.*430.00.*330.00/s);
    el("[data-cr-festa=modifica]").click();
    assert.equal(w.MEDUZA_FESTE_RICAVI.inModifica(), true);
    el("[name=prezzo]").value = "55,50";
    el(".cr-festa-form").dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true })); await tick();
    assert.equal(festa.prezzo_persona, 55.5, el("#cr-feste").textContent);
    assert.equal(festa.sala.allestimento.fiori, "Fiori prova");
    assert.equal(festa.sala.riservati.festeggiato, "Nome prova");
    assert.deepEqual(festa.menu, menu);
    assert.equal(w.MEDUZA_FESTE_RICAVI.inModifica(), false);
    assert.match(el(".cr-festa-dettaglio").textContent, /2775.00/);
    el("[data-cr-festa=stampa]").click();
    assert.match(el("#sv-foglio-fr").contentDocument.body.textContent, /Conferma di prenotazione.*2775.00/s);
  } finally { w.close(); }
  console.log("FESTE RICAVI OK — lettura e modifica separate, stampa, permessi e integrità");
})().catch(e => { console.error(e); process.exitCode = 1; });