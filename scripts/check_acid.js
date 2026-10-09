/* MEDUZA · check_acid.js — i salvataggi dal web sono tutto-o-niente? (D-067)
 *
 * Gira SOLO sul Postgres LOCALE del Pi (DATABASE_URL_LOCAL), mai su Neon: scrive e
 * cancella righe di prova. Chiama gli handler veri di api/ con una richiesta finta e
 * un cookie firmato con un segreto di prova, poi guarda il DATABASE, non la risposta.
 *
 * Cosa dimostra, uno per uno i difetti trovati il 27/09:
 *   1. PUT con dati non validi -> 400 e NESSUNA transazione lasciata aperta: il
 *      salvataggio dopo e' davvero sul disco (letto da una connessione diversa).
 *   2. PUT che fallisce a meta' (ingrediente rifiutato dal DB) -> la scheda e' identica
 *      a prima: niente campi aggiornati senza ingredienti.
 *   3. PUT con versione vecchia -> 409, niente sovrascritto.
 *   4. POST scheda con ingrediente non valido -> 400, nessuna scheda orfana.
 *   5. prezzi_base: una richiesta con un valore storto non scrive NIENTE; salvare un
 *      promemoria non tocca il prezzo; la risposta riporta cio' che e' scritto.
 *   6. Due PUT concorrenti con la stessa versione: uno passa, l'altro 409.
 *   7. prezzi_base, prezzo massimo (D-083): indipendente da prezzo e nota, validato, letto.
 *
 * Uso: set -a && . ./.env.local && set +a && node scripts/check_acid.js
 */
"use strict";
const path = require("path");
const ROOT = path.join(__dirname, "..");
const { Pool } = require("pg");

const URL_LOCALE = process.env.DATABASE_URL_LOCAL;
if (!URL_LOCALE || !/localhost|127\.0\.0\.1/.test(URL_LOCALE)) {
  console.error("STOP: serve DATABASE_URL_LOCAL su localhost. Questo test scrive: mai su Neon.");
  process.exit(2);
}
/* gli handler leggono DATABASE_URL: lo si punta al locale PRIMA di caricarli */
process.env.DATABASE_URL = URL_LOCALE;
delete process.env.POSTGRES_URL;
const A = require(path.join(ROOT, "api", "_lib", "auth.js"));
const SEGRETO = "segreto-di-prova-solo-locale-0123456789abcdef";
process.env.MEDUZA_USER = "prova";
process.env.MEDUZA_PASS_HASH = A.hashPassword("x");
process.env.MEDUZA_COOKIE_SECRET = SEGRETO;
/* cookie dell'account di emergenza nel formato D-072 (porta l'impronta dell'hash) */
const COOKIE = A.COOKIE + "=" + A.cookieEnv(A.config(process.env));

const apiPut = require(path.join(ROOT, "api", "_rotte", "preparazione.js"));
const apiPost = require(path.join(ROOT, "api", "_rotte", "preparazioni.js"));
const apiPb = require(path.join(ROOT, "api", "_rotte", "prezzi_base.js"));

let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

function chiama(fn, method, url, body) {
  return new Promise((fatto) => {
    const req = { method, url, headers: { cookie: COOKIE },
      body: body === undefined ? undefined : JSON.stringify(body), on() {} };
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k] = v; },
      end(x) { let j = null; try { j = JSON.parse(x || "null"); } catch {} fatto({ s: this.statusCode, j }); } };
    fn(req, res).catch(e => fatto({ s: 599, j: { errore: String(e) } }));
  });
}

(async () => {
  /* connessione DIVERSA da quella degli handler: vede solo cio' che e' committato */
  const occhio = new Pool({ connectionString: URL_LOCALE, max: 1 });
  const T = "meduza";
  const PFX = "__ACID_PROVA__";
  const pulisci = async () => {
    await occhio.query("DELETE FROM preparazione WHERE tenant_id=$1 AND nome LIKE $2", [T, PFX + "%"]);
    await occhio.query("DELETE FROM prezzi_base WHERE tenant_id=$1 AND chiave LIKE $2", [T, PFX + "%"]);
  };
  await pulisci();
  try {
    /* ---- 4. POST con ingrediente non valido: nessuna scheda orfana ---- */
    const prima = (await occhio.query("SELECT count(*)::int c FROM preparazione WHERE tenant_id=$1", [T])).rows[0].c;
    const r4 = await chiama(apiPost, "POST", "/api/preparazioni",
      { nome: PFX + " A", data_prep: "2026-09-27", ingredienti: [{ descrizione: "sale", qty: "abc" }] });
    const dopo = (await occhio.query("SELECT count(*)::int c FROM preparazione WHERE tenant_id=$1", [T])).rows[0].c;
    ok(r4.s === 400 && dopo === prima, "POST con quantità non valida -> 400 e nessuna scheda creata (" + r4.s + ")");
    const r4b = await chiama(apiPost, "POST", "/api/preparazioni",
      { nome: PFX + " A", data_prep: "2026-02-31", ingredienti: [] });
    ok(r4b.s === 400, "POST con data inesistente (31/02) -> 400, non 502");

    /* ---- creazione valida ---- */
    const c = await chiama(apiPost, "POST", "/api/preparazioni",
      { nome: PFX + " B", data_prep: "2026-09-27", ingredienti: [{ descrizione: "acqua", qty: 1, unita: "LT" }, { descrizione: "sale", qty: 0.01 }] });
    ok(c.s === 201 && c.j.id && c.j.versione, "POST valido -> 201 con id e versione");
    const id = c.j.id;
    const nIng = (await occhio.query("SELECT count(*)::int c FROM preparazione_ingrediente WHERE tenant_id=$1 AND preparazione_id=$2", [T, id])).rows[0].c;
    ok(nIng === 2, "scheda e 2 ingredienti scritti insieme (" + nIng + ")");

    /* ---- 1. PUT non valido non lascia transazioni aperte ---- */
    const r1 = await chiama(apiPut, "PUT", "/api/preparazione?id=" + id, { data_prep: "27/09/2026" });
    ok(r1.s === 400, "PUT con data non valida -> 400");
    const r1b = await chiama(apiPut, "PUT", "/api/preparazione?id=" + id, { lotto_interno: "   " });
    ok(r1b.s === 400, "PUT con lotto vuoto -> 400");
    const r1c = await chiama(apiPut, "PUT", "/api/preparazione?id=" + id, { note: "dopo-il-400" });
    const vista = (await occhio.query("SELECT note FROM preparazione WHERE tenant_id=$1 AND id=$2", [T, id])).rows[0];
    ok(r1c.s === 200 && vista.note === "dopo-il-400",
      "il salvataggio DOPO un 400 è sul disco, visto da un'altra connessione (era il falso salvataggio)");
    const aperte = (await occhio.query(
      "SELECT count(*)::int c FROM pg_stat_activity WHERE application_name='meduza-web' AND state LIKE 'idle in transaction%'")).rows[0].c;
    ok(aperte === 0, "nessuna connessione del web resta 'idle in transaction' (" + aperte + ")");

    /* ---- 2. PUT che fallisce a meta': tutto o niente ---- */
    const g = await chiama(apiPut, "GET", "/api/preparazione?id=" + id);
    const v0 = g.j.scheda.versione;
    const r2 = await chiama(apiPut, "PUT", "/api/preparazione?id=" + id, {
      nome: PFX + " B CAMBIATO", versione: v0,
      ingredienti: [{ descrizione: "x", n_riga: 1.5 }] });
    const dopo2 = (await occhio.query("SELECT nome FROM preparazione WHERE tenant_id=$1 AND id=$2", [T, id])).rows[0];
    const ing2 = (await occhio.query("SELECT count(*)::int c FROM preparazione_ingrediente WHERE tenant_id=$1 AND preparazione_id=$2", [T, id])).rows[0].c;
    ok(r2.s === 400 && dopo2.nome === PFX + " B" && ing2 === 2,
      "PUT con un ingrediente non valido -> nome invariato e ingredienti intatti");
    /* fallimento DENTRO la transazione: descrizione troppo lunga per nessuno, forziamo un
       errore del DB con un lotto che collide su un'altra scheda via indice unico */
    const altra = await chiama(apiPost, "POST", "/api/preparazioni", { nome: PFX + " C", data_prep: "2026-09-27" });
    const r2b = await chiama(apiPut, "PUT", "/api/preparazione?id=" + id, {
      nome: PFX + " B CAMBIATO", lotto_interno: altra.j.lotto_interno, ingredienti: [] });
    const dopo2b = (await occhio.query("SELECT nome FROM preparazione WHERE tenant_id=$1 AND id=$2", [T, id])).rows[0];
    const ing2b = (await occhio.query("SELECT count(*)::int c FROM preparazione_ingrediente WHERE tenant_id=$1 AND preparazione_id=$2", [T, id])).rows[0].c;
    ok(r2b.s === 409 && dopo2b.nome === PFX + " B" && ing2b === 2,
      "PUT rifiutato a transazione aperta (lotto preso) -> ROLLBACK: nome e ingredienti intatti");

    /* ---- 3. versione vecchia -> 409 ---- */
    const g3 = await chiama(apiPut, "GET", "/api/preparazione?id=" + id);
    const v3 = g3.j.scheda.versione;
    const a3 = await chiama(apiPut, "PUT", "/api/preparazione?id=" + id, { note: "tablet", versione: v3 });
    const b3 = await chiama(apiPut, "PUT", "/api/preparazione?id=" + id, { note: "telefono", versione: v3 });
    const n3 = (await occhio.query("SELECT note FROM preparazione WHERE tenant_id=$1 AND id=$2", [T, id])).rows[0].note;
    ok(a3.s === 200 && b3.s === 409 && n3 === "tablet",
      "secondo salvataggio con versione vecchia -> 409, il primo non viene sovrascritto");

    /* ---- 6. concorrenza vera ---- */
    const g6 = await chiama(apiPut, "GET", "/api/preparazione?id=" + id);
    const v6 = g6.j.scheda.versione;
    const [x, y] = await Promise.all([
      chiama(apiPut, "PUT", "/api/preparazione?id=" + id, { note: "uno", versione: v6 }),
      chiama(apiPut, "PUT", "/api/preparazione?id=" + id, { note: "due", versione: v6 })]);
    ok([x.s, y.s].sort().join() === "200,409", "due PUT simultanei con la stessa versione: uno 200, l'altro 409 (" + x.s + "," + y.s + ")");

    /* ---- 5. prezzi_base ---- */
    const K1 = PFX + "|F|KG", K2 = PFX + "|G|KG";
    const p0 = await chiama(apiPb, "POST", "/api/prezzi_base", { prezzi: { [K1]: 5, [K2]: "abc" } });
    const c0 = (await occhio.query("SELECT count(*)::int c FROM prezzi_base WHERE tenant_id=$1 AND chiave LIKE $2", [T, PFX + "%"])).rows[0].c;
    ok(p0.s === 400 && c0 === 0, "prezzi_base: un valore storto rifiuta TUTTA la richiesta, zero righe scritte");
    const p1 = await chiama(apiPb, "POST", "/api/prezzi_base", { prezzi: { [K1]: 5, [K2]: 7 }, unita: { [K1]: "KG" } });
    ok(p1.s === 200 && p1.j.scritto[K1].prezzo === 5 && p1.j.scritto[K2].prezzo === 7, "prezzi_base: la risposta riporta cio' che è scritto");
    const p2 = await chiama(apiPb, "POST", "/api/prezzi_base", { note: { [K1]: "[{\"prezzo\":\"4\"}]" } });
    const r5 = (await occhio.query("SELECT prezzo, note FROM prezzi_base WHERE tenant_id=$1 AND chiave=$2", [T, K1])).rows[0];
    ok(p2.s === 200 && Number(r5.prezzo) === 5 && r5.note.includes("4"), "salvare un promemoria NON riscrive il prezzo di riferimento");
    await chiama(apiPb, "POST", "/api/prezzi_base", { prezzi: { [K1]: null } });
    const r6 = (await occhio.query("SELECT prezzo, note FROM prezzi_base WHERE tenant_id=$1 AND chiave=$2", [T, K1])).rows[0];
    ok(r6 && Number(r6.prezzo) === 0 && r6.note, "togliere il prezzo lascia la nota");
    await chiama(apiPb, "POST", "/api/prezzi_base", { note: { [K1]: null } });
    const r7 = (await occhio.query("SELECT 1 FROM prezzi_base WHERE tenant_id=$1 AND chiave=$2", [T, K1])).rowCount;
    ok(r7 === 0, "senza prezzo e senza nota la riga sparisce");
    /* D-083: il prezzo massimo, indipendente da prezzo e nota */
    const m0 = await chiama(apiPb, "POST", "/api/prezzi_base", { massimi: { [K1]: "2,40", [K2]: -1 } });
    const cm0 = (await occhio.query("SELECT count(*)::int c FROM prezzi_base WHERE tenant_id=$1 AND chiave=$2", [T, K1])).rows[0].c;
    ok(m0.s === 400 && cm0 === 0, "massimo storto (negativo) rifiuta tutta la richiesta");
    const m1 = await chiama(apiPb, "POST", "/api/prezzi_base", { massimi: { [K1]: "2,40" }, unita: { [K1]: "KG" } });
    const rm1 = (await occhio.query("SELECT prezzo, massimo, unita FROM prezzi_base WHERE tenant_id=$1 AND chiave=$2", [T, K1])).rows[0];
    ok(m1.s === 200 && m1.j.scritto[K1].massimo === 2.4 && rm1 && Number(rm1.massimo) === 2.4 && Number(rm1.prezzo) === 0
      && rm1.unita === "KG", "un massimo da solo crea la riga (prezzo 0, unita' della chiave)");
    await chiama(apiPb, "POST", "/api/prezzi_base", { prezzi: { [K1]: 2 } });
    const rm2 = (await occhio.query("SELECT prezzo, massimo FROM prezzi_base WHERE tenant_id=$1 AND chiave=$2", [T, K1])).rows[0];
    ok(Number(rm2.prezzo) === 2 && Number(rm2.massimo) === 2.4, "salvare il prezzo base NON tocca il massimo");
    const g1 = await chiama(apiPb, "GET", "/api/prezzi_base");
    ok(g1.s === 200 && g1.j.massimi && g1.j.massimi[K1] === 2.4, "GET restituisce i massimi");
    await chiama(apiPb, "POST", "/api/prezzi_base", { prezzi: { [K1]: null } });
    await chiama(apiPb, "POST", "/api/prezzi_base", { massimi: { [K1]: null } });
    const rm3 = (await occhio.query("SELECT 1 FROM prezzi_base WHERE tenant_id=$1 AND chiave=$2", [T, K1])).rowCount;
    ok(rm3 === 0, "tolti prezzo e massimo (nota gia' vuota) la riga sparisce");
  } finally {
    await pulisci();
    await occhio.end();
    const DB = require(path.join(ROOT, "api", "_lib", "db.js"));
    const pw = DB.pool(); if (pw) await pw.end();
  }
  console.log(ko ? "\nACID KO — " + ko + "/" + n : "\nACID OK — " + n + " asserzioni");
  process.exit(ko ? 1 : 0);
})();
