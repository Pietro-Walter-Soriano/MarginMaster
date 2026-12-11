/* Centri: esclusione persistente, precedenze e rimappatura su dati sintetici. */
"use strict";
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { JSDOM } = require("jsdom");
const A = require("../api/_lib/auth.js"), DB = require("../api/_lib/db.js"), AUD = require("../api/_lib/audit.js");
const reparti = require("../api/_rotte/reparti.js");

const coppia = { descrizione: "Farina prova", fornitore: "Mulino prova" };
const riga = { ...coppia, data: "2026-12-10", categoria: "Farine", totale: 100 };
const centri = [{ id: 1, nome: "Cucina", attivo: true }, { id: 2, nome: "Pizzeria", attivo: true }];
const lista = [[coppia.fornitore, coppia.descrizione, 1, 5]];
const tracce = [], richieste = [];
let escluso = false, quote = [], livello = 1, limitato = false;
const record = ([reparto_id, quota]) => ({ ...coppia, reparto_id, quota });
const pool = { async query(sql, [tenant, ds, fs, id, quota] = []) {
  assert.equal(tenant, "meduza");
  if (sql.includes("FROM reparto_accesso")) return { rows: limitato ? [{ reparto_id: 1 }] : [] };
  if (sql.includes("pg_advisory_xact_lock")) return { rows: [] };
  if (sql.includes("FROM reparto_articolo_escluso") && sql.startsWith("SELECT")) return { rows: escluso ? [coppia] : [] };
  if (sql.includes("INSERT INTO reparto_articolo_escluso")) { assert.deepEqual([ds, fs], [[coppia.descrizione], [coppia.fornitore]]); escluso = true; return { rows: [] }; }
  if (sql.includes("DELETE FROM reparto_articolo_escluso")) { escluso = false; return { rows: [] }; }
  if (sql.startsWith("SELECT") && sql.includes("FROM reparto_articolo")) return { rows: quote.map(record) };
  if (sql.startsWith("DELETE FROM reparto_articolo")) { quote = []; return { rows: [] }; }
  if (sql.startsWith("INSERT INTO reparto_articolo")) { quote.push([id, quota]); return { rows: [] }; }
  if (sql.includes("FROM reparto WHERE")) return { rows: sql.includes("ANY") ? centri.filter(x => ds.includes(x.id)) : centri };
  if (sql.includes("FROM lista_riga")) return { rows: lista.map(([fornitore, descrizione, reparto_id, quantita]) => ({ fornitore, descrizione, reparto_id, quantita })) };
  if (/FROM (reparto_regola|reparto_budget|consegna_riga|ordine_riga)\b/.test(sql)) return { rows: [] };
  assert.fail(sql);
} };
A.config = () => ({});
A.accesso = async () => ({ sess: { livello, locale: "meduza", utente: "prova", permessi: { reparti: true, ordini_crea: true } } });
DB.pool = () => pool;
DB.transazione = (p, fn) => fn(p);
AUD.scriviMolte = async (_p, _t, _s, v) => tracce.push(...v);
async function api(body) {
  const res = { setHeader() {}, end(s) { this.j = JSON.parse(s); } };
  await reparti({ method: body ? "POST" : "GET", body, headers: { "content-type": "application/json" } }, res);
  return res;
}

(async () => {
  const { window: w } = new JSDOM("<main></main>", { runScripts: "outside-only", url: "https://meduza.test" });
  try {
    const d = w.document, key = (a, b) => a + "|" + b;
    const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    w.MEDUZA = { puo: () => true, D: {}, esc, escA: esc, num: String, eur: String, dIT: String, oggi: () => riga.data,
      MACRO_BENCH: new Set(["food"]), famMacro: m => m, macroDiCat: () => "food", urChiave: key, righeIn: () => [riga],
      range: i => i ? { from: "2026-12-08", to: "2026-12-09", gg: 2 } : { from: "2026-12-10", to: "2026-12-11", gg: 2 },
      nomePrec: () => "al periodo precedente", LIMITI: { da: "2026-01-01", a: "2026-12-11" } };
    w.fetch = async (_url, opt) => {
      const body = opt?.body && JSON.parse(opt.body);
      if (body) richieste.push(body);
      const r = await api(body);
      return { status: r.statusCode, ok: r.statusCode === 200, json: async () => r.j };
    };
    for (const f of ["reparti_calc", "views_reparti"]) w.eval(fs.readFileSync(path.join(__dirname, `../src/${f}.js`), "utf8"));
    const RP = w.MEDUZA_REPARTI, main = d.querySelector("main"), tick = () => new Promise(r => setImmediate(r));
    main.innerHTML = RP.bottoneHtml() + RP.pannelloHtml();
    RP.aggancia({ inner: main }, { descForn: { [coppia.fornitore]: [coppia.descrizione] } }, riga);
    const el = s => main.querySelector(s), clic = async s => { el(s).click(); await tick(); };
    const quotaDi = () => RP._quoteDi(riga, RP._stato.srv.dati);
    await clic("[data-rp-apri]");
    assert.equal(quotaDi().f, "lista");
    assert.equal(main.querySelectorAll("[data-rp-qc]:checked").length, 0, "le quote automatiche non precompilano l'editor");
    await clic("[data-rp-nessuno]");
    assert.equal(richieste.at(-1).senza_centri, true);
    assert.equal(quotaDi(), null);
    assert.equal(RP._stato.calc.cur.nodi.get(0).t, 100, "la spesa non sparisce dai totali");
    assert.deepEqual((await api()).j.articoli_esclusi, [[coppia.descrizione, coppia.fornitore]]);
    await RP.carica(true);
    assert.equal(quotaDi(), null);
    await clic("[data-rp-qc='2']");
    const q = el("[data-rp-qv='2']");
    assert.equal(q.value, "");
    q.value = "100"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
    await clic("[data-rp-ok]");
    assert.equal(escluso, false);
    assert.equal(JSON.stringify(quotaDi().q), "[[2,100]]", "la scelta manuale prevale sulla lista");
    await clic("[data-rp-auto]");
    assert.equal(quotaDi().f, "lista", "ritorno all'automatica distinto da Nessun centro");
    assert.equal(tracce[0].campi.divisione.a, "nessun centro");
    assert.equal((await api({ ...richieste[0], quote: [{ reparto: 1, quota: 100 }] })).statusCode, 400);
    await clic("[data-rp-ok]");
    assert.equal(escluso, true, "Salva con zero centri è un'esclusione persistente");
    livello = 2; limitato = true;
    assert.deepEqual((await api()).j.articoli_esclusi, []);
    assert.equal((await api(richieste[0])).statusCode, 403);
    console.log("CENTRI ARTICOLO OK — nessuna forzatura, esclusione persistente, rimappatura, automatica e permessi");
  } finally { w.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });