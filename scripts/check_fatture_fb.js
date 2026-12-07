/* node scripts/check_fatture_fb.js
 * D-312/D-316: filtro cibo e bevande, Setup LV1 e permesso dei cinque riquadri. DB finto, vista Fatture reale in jsdom. */
"use strict";
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { JSDOM } = require("jsdom");
const zlib = require("node:zlib");
const P = require("../api/_lib/permessi.js");
const FB = require("../api/_lib/famiglie_fb.js");
const A = require("../api/_lib/auth.js");
const DB = require("../api/_lib/db.js");

/* ---- permessi: di partenza il LV2 ha «solo cibo e bevande», non l'archivio completo; il LV3 niente */
const e2 = P.effettivi(2, {}), e3 = P.effettivi(3, {}), e1 = P.effettivi(1, {});
assert.equal(e2.fatture_fb, true); assert.equal(e2.fatture_tutte, false);
assert.equal(e3.fatture_fb, false); assert.equal(e3.fatture_tutte, false);
assert.equal(e1.fatture_fb && e1.fatture_tutte, true);
assert.equal(P.effettivi(2, { fatture_tutte: true }).fatture_tutte, true, "il livello 1 puo' dare l'archivio completo");
assert.equal(P.effettivi(2, { contabili: false, fatture_tutte: true }).fatture_tutte, false, "l'archivio completo richiede i contabili");
assert.equal(P.effettivi(2, { contabili: false }).fatture_fb, true, "solo cibo e bevande NON richiede i contabili");
assert.equal(P.effettivi(3, { fatture_fb: true }).fatture_fb, true, "si puo' dare anche a un LV3");
assert.equal(P.effettivi(3, {}, { fatture_fb: true }).contabili, false, "...senza aprire i dati contabili");
assert.ok(P.CATALOGO.find(x => x.id === "fatture_fb") && P.CATALOGO.find(x => x.id === "fatture_tutte"), "entrambi sono nella tabella «chi vede cosa»");
assert.equal(P.CATALOGO.find(x => x.id === "fatture_riepilogo")?.nome, "Fatture — vedere il riepilogo");
assert.deepEqual([e1.fatture_riepilogo, e2.fatture_riepilogo, e3.fatture_riepilogo], [true, false, false]);
assert.equal(P.effettivi(2, { fatture_tutte: true }).fatture_riepilogo, false, "l'archivio completo non abilita i riquadri");
assert.equal(P.effettivi(2, { contabili: false, fatture_riepilogo: true }).fatture_riepilogo, false);
assert.equal(P.effettivi(2, {}, { fatture_riepilogo: true }).fatture_riepilogo, true, "delegabile anche a una persona");
assert.equal(P.effettivi(2, {}).accessi, false);

/* ---- Setup: solo il livello 1 (o l'emergenza) */
assert.equal(P.eLivello1({ livello: 1 }), true);
assert.equal(P.eLivello1({ livello: 2, fonte: "env" }), true);
assert.equal(P.eLivello1({ livello: 2, permessi: { prezzi_base: true } }), false, "il permesso dei benchmark non apre Setup");
assert.equal(P.eLivello1(null), false);

/* ---- la regola «cibo e bevande»: una fattura con almeno una riga FOOD/BEVERAGE */
const mappa = require("../config/merceologia.json").macro.mappa; mappa.Affitti = "UTENZE"; mappa.Detersivi = "ATTREZZATURE E MATERIALI";
const scelte = { cat: new Set(["Dolci creati"]), prod: new Set([FB.k("Cosa spostata", null)]) };
const payload = { acquisti: [
  { idSdi: "1", fornitore: "Pescheria", righe: [{ categoria: "Pesce", descrizione: "Orata" }] },
  { idSdi: "2", fornitore: "Proprietario", righe: [{ categoria: "Affitti", descrizione: "Canone" }] },
  { idSdi: "3", fornitore: "Metro", righe: [{ categoria: "Detersivi", descrizione: "Sgrassatore" }, { categoria: "Bevande", descrizione: "Birra" }] },
  { idSdi: "4", fornitore: "Pulizie", righe: [{ categoria: "Detersivi", descrizione: "Spugne" }] },
  { idSdi: "5", fornitore: "Pasticceria", righe: [{ categoria: "Dolci creati", descrizione: "Torta" }] },
  { idSdi: "6", fornitore: "Altro", righe: [{ categoria: "Affitti", descrizione: "Cosa spostata" }] },
  { idSdi: null, fornitore: "Senza id", righe: [{ categoria: "Pesce", descrizione: "x" }] },
] };
const set = FB.fattureFB(payload, mappa, scelte);
assert.deepEqual([...set].sort(), ["1", "3", "5", "6"], "cibo, bevande (anche misto), categoria creata da Setup e prodotto spostato a mano; non affitto ne' sola attrezzatura");

async function provaRiquadri(lv2, conRiepilogo, lv1) {
  const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only", url: "https://meduza.test" });
  const w = dom.window, d = w.document;
  const q = s => d.querySelector(s);
  const script = readFileSync(join(__dirname, "../src/views_fatture.js"), "utf8");
  const rispondi = (j, stato = 200) => { w.fetch = async () => ({ ok: stato === 200, status: stato, json: async () => structuredClone(j) }); };
  const carica = async j => { rispondi(j); w.MEDUZA_FATTURE.carica(true); await new Promise(r => setImmediate(r)); };
  w.MEDUZA = { D: { acquisti: [] }, getCustom: () => null, getPer: () => "365",
    range: () => ({ from: "2026-01-01", to: "2026-12-31" }), num: String, eur: (v) => v + " €", dIT: String,
    fatturaEsclusa: () => null, urlFattura: s => "/api/fattura?sdi=" + s };
  try {
    rispondi(lv2);
    w.eval(script);
    const vista = w.VIEWS.fatture();
    d.body.innerHTML = vista.html;
    vista.after();
    await new Promise(r => setImmediate(r));
    assert.equal(q("#ft-kpi").hidden, true);
    assert.equal(q("#ft-kpi").childElementCount, 0);
    assert.equal(q("#ft-root").style.getPropertyValue("--ft-kpi-h"), "0px");
    assert.equal(d.querySelectorAll("#ft-lista tbody tr").length, lv2.fatture.length);
    assert.ok(q("#ft-stato") && q("#ft-q") && q("#ft-lista .ft-forn[href]"), "filtri e documenti restano disponibili");
    await carica(conRiepilogo);
    assert.equal(q("#ft-kpi").hidden, false);
    assert.equal(q("#ft-kpi").childElementCount, 5);
    await carica(lv2);
    assert.equal(q("#ft-kpi").childElementCount, 0, "togliere il permesso rimuove i riquadri al nuovo caricamento");
    await carica(lv1);
    assert.equal(q("#ft-kpi").childElementCount, 5);
  } finally { w.close(); }
}

/* ---- il server: /api/fatture e /api/fattura per un LV2 con «solo cibo e bevande» */
(async () => {
  const gz = zlib.gzipSync(JSON.stringify(payload));
  const testate = ["1", "2", "3", "4", "5", "6"].map(id => ({ id_sdi: id, numero: "N" + id, data: "2026-11-0" + id, data_ricezione: null, tipo_documento: "TD01", fornitore: "F" + id,
    piva: null, e_nota_credito: false, netto_a_pagare: 10, importo_totale: 10, ritenuta: null, causale: null, scadenza: null, n: 1, imp: 10, iva: 1, doc: true, al: 0 }));
  const pool = { query: async (sql) => {
    if (/FROM payload_cache/.test(sql)) return { rows: [{ gz, generato: new Date("2026-12-01") }] };
    if (/FROM voce_creata/.test(sql)) return { rows: [{ livello: "categoria", voce: "Dolci creati", macro: "FOOD", comporta: null }] };
    if (/FROM classe_manuale/.test(sql)) return { rows: [{ descrizione: "Cosa spostata", fornitore: "Altro", categoria: "Affitti", macro: "FOOD" }] };
    if (/FROM fattura f/.test(sql)) return { rows: testate };
    return { rows: [] };
  } };
  DB.pool = () => pool;
  FB._azzera();
  const origAccesso = A.accesso;
  const chiama = async (modulo, permessi, url, metodo = "GET") => {
    A.accesso = async (req, cfg, perm) => { const sess = { utente: "u", livello: 2, locale: "meduza", permessi }; return perm && !P.puo(sess, perm) ? { codice: 403, errore: "no" } : { sess }; };
    A.config = () => ({});
    const res = { headers: {}, statusCode: 0, body: "", setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b ? b.toString() : ""; } };
    await require(modulo)({ method: metodo, url, headers: {}, body: undefined }, res);
    return res;
  };
  try {
    const lv2 = P.effettivi(2, {}), tutte = P.effettivi(2, { fatture_tutte: true }), nessuna = P.effettivi(3, {});
    let r = await chiama("../api/_rotte/fatture.js", lv2, "/api/fatture");
    assert.equal(r.statusCode, 200, r.body);
    let j = JSON.parse(r.body);
    assert.deepEqual(j.fatture.map(f => f.s).sort(), ["1", "3", "5", "6"], "il LV2 riceve SOLO le fatture di cibo e bevande: le altre non partono dal server");
    assert.equal(j.solo_fb, true); assert.equal(j.fb_ok, true);
    assert.equal(j.puo_riepilogo, false);
    const datiLv2 = j;
    assert.ok(!r.body.includes("Canone") && !JSON.stringify(j).includes('"s":"2"'), "nessuna traccia dell'affitto");
    r = await chiama("../api/_rotte/fatture.js", tutte, "/api/fatture");
    j = JSON.parse(r.body);
    assert.equal(j.fatture.length, 6, "con l'archivio completo le vede tutte"); assert.equal(j.solo_fb, false);
    assert.equal(j.puo_riepilogo, false);
    const conRiepilogo = JSON.parse((await chiama("../api/_rotte/fatture.js", P.effettivi(2, { fatture_riepilogo: true }), "/api/fatture")).body);
    assert.equal(conRiepilogo.puo_riepilogo, true);
    assert.deepEqual(conRiepilogo.fatture, datiLv2.fatture, "dare il riepilogo non amplia il perimetro delle fatture");
    const datiLv1 = JSON.parse((await chiama("../api/_rotte/fatture.js", e1, "/api/fatture")).body);
    assert.equal(datiLv1.puo_riepilogo, true);
    await provaRiquadri(datiLv2, conRiepilogo, datiLv1);
    r = await chiama("../api/_rotte/fatture.js", nessuna, "/api/fatture");
    assert.equal(r.statusCode, 403, "senza nessuno dei due permessi: 403");
    /* l'XML di una fattura che non e' di cibo: 403 anche indovinando l'id */
    r = await chiama("../api/_rotte/fattura.js", lv2, "/api/fattura?sdi=2");
    assert.equal(r.statusCode, 403, "l'XML dell'affitto non si apre");
    r = await chiama("../api/_rotte/fattura.js", nessuna, "/api/fattura?sdi=1");
    assert.equal(r.statusCode, 403);
    /* senza payload non si puo' classificare: niente, non tutto */
    pool.query = async (sql) => { if (/FROM payload_cache/.test(sql)) return { rows: [] }; if (/FROM fattura f/.test(sql)) return { rows: testate }; return { rows: [] }; };
    FB._azzera();
    r = await chiama("../api/_rotte/fatture.js", lv2, "/api/fatture");
    j = JSON.parse(r.body);
    assert.equal(j.fatture.length, 0, "senza payload il LV2 non vede niente (mai «tutte»)"); assert.equal(j.fb_ok, false);
  } finally { A.accesso = origAccesso; }
  console.log("FATTURE CIBO E BEVANDE + PERMESSO RIEPILOGO + SETUP LIVELLO 1 — OK");
})().catch(e => { console.error(e); process.exit(1); });
