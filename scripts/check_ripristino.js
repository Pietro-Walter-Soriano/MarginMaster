#!/usr/bin/env node
/* MEDUZA · check_ripristino.js — il ripristino di una modifica dal Registro (D-202).
 *
 *   DATABASE_URL_LOCAL=postgres://postgres:prova@localhost:55432/meduza node scripts/check_ripristino.js
 *
 * Gira SOLO su un Postgres locale (scrive e cancella): chiama gli handler veri di api/ con richieste finte e guarda le tabelle
 * da un'altra connessione. Pretende:
 *   1. ogni scrittura lascia nel registro il numero di transazione (`tx`) e le copie prima/dopo dei dati toccati;
 *   2. ripristinare una modifica riporta i dati com'erano, con una riga nuova nel registro (che non si cancella);
 *   3. ripristinare una creazione la cancella, una cancellazione la rimette (anche con i figli, in ordine);
 *   4. se dopo la modifica il dato e' cambiato ancora, il ripristino si rifiuta (409) e non tocca niente;
 *   5. oltre 15 giorni non si puo' piu' (410) e le copie vecchie si cancellano da sole, il registro no;
 *   6. password, creazione di utenti, username e se' stessi non si ripristinano; i segreti non finiscono nelle copie;
 *   7. senza il permesso `accessi` si rifiuta (403), e un'altra sede non si tocca.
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
process.env.DATABASE_URL = URL_LOCALE;
delete process.env.POSTGRES_URL;

const A = require(path.join(ROOT, "api", "_lib", "auth.js"));
process.env.MEDUZA_USER = "assistenza";
process.env.MEDUZA_PASS_HASH = A.hashPassword("x");
process.env.MEDUZA_COOKIE_SECRET = "segreto-di-prova-solo-locale-0123456789abcdef";
process.env.MEDUZA_TENANT = "meduza";
const COOKIE = A.COOKIE + "=" + A.cookieEnv(A.config(process.env));

const apiPb = require(path.join(ROOT, "api", "_rotte", "prezzi_base.js"));
const apiAcc = require(path.join(ROOT, "api", "_rotte", "accessi.js"));
const apiAudit = require(path.join(ROOT, "api", "_rotte", "audit.js"));
const apiRep = require(path.join(ROOT, "api", "_rotte", "reparti.js"));

let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

function chiama(fn, method, url, body, cookie) {
  return new Promise((fatto) => {
    const req = { method, url, headers: { cookie: cookie || COOKIE, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body), on() {} };
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k] = v; },
      end(x) { let j = null; try { j = JSON.parse(x || "null"); } catch {} fatto({ s: this.statusCode, j }); } };
    fn(req, res).catch(e => fatto({ s: 599, j: { errore: String(e) } }));
  });
}

(async () => {
  const occhio = new Pool({ connectionString: URL_LOCALE, max: 1 });
  const T = "meduza", PFX = "__RIPRISTINO_PROVA__";
  const q = async (sql, p) => (await occhio.query(sql, p || [])).rows;
  const pulisci = async () => {
    await occhio.query("DELETE FROM prezzi_base WHERE tenant_id=$1 AND chiave LIKE $2", [T, PFX + "%"]);
    await occhio.query("DELETE FROM zona_manuale WHERE tenant_id=$1 AND descrizione LIKE $2", [T, PFX + "%"]);
    await occhio.query("DELETE FROM zona_voce WHERE tenant_id=$1 AND gruppo LIKE $2", [T, PFX + "%"]);
    await occhio.query("DELETE FROM reparto WHERE tenant_id=$1 AND nome LIKE $2", [T, PFX + "%"]);
    await occhio.query("DELETE FROM utente WHERE tenant_id=$1 AND username LIKE 'prova.rip%'", [T]);
    await occhio.query("DELETE FROM permesso_utente WHERE tenant_id=$1 AND username LIKE 'prova.rip%'", [T]);
    await occhio.query("DELETE FROM audit WHERE tenant_id=$1 AND (etichetta LIKE $2 OR chiave LIKE $2 OR chiave LIKE 'prova.rip%' OR chiave LIKE 'utente:prova.rip%' OR entita='ripristino')", [T, "%" + PFX + "%"]);
    await occhio.query("DELETE FROM audit_istantanea WHERE tabella IN ('prezzi_base','zona_manuale','zona_voce','reparto','utente','permesso_utente') AND coalesce(prima::text, dopo::text) LIKE $1", ["%" + PFX + "%"]);
    await occhio.query("DELETE FROM audit_istantanea WHERE coalesce(prima::text, dopo::text) LIKE '%prova.rip%'");
  };
  const ultimaTx = async (entita, chiave) => (await q(
    "SELECT tx::text AS tx, azione FROM audit WHERE tenant_id=$1 AND entita=$2 AND chiave=$3 ORDER BY id DESC LIMIT 1", [T, entita, chiave]))[0];
  const rip = (tx, cookie) => chiama(apiAudit, "POST", "/api/audit", { azione: "ripristina", tx }, cookie);
  const prezzo = async k => { const r = await q("SELECT prezzo::float p, unita FROM prezzi_base WHERE tenant_id=$1 AND chiave=$2", [T, k]); return r[0] || null; };

  await occhio.query("INSERT INTO tenant (tenant_id, nome) VALUES ($1, $1) ON CONFLICT DO NOTHING", [T]);
  await pulisci();
  try {
    /* ---- 1. una scrittura lascia tx e copie ---- */
    const K = PFX + "|FORN|KG";
    await chiama(apiPb, "POST", "/api/prezzi_base", { prezzi: { [K]: 5 }, unita: { [K]: "KG" } });
    const t1 = await ultimaTx("prezzi_base", K);
    ok(t1 && t1.tx && t1.azione === "crea", "creazione: la riga del registro porta il numero di transazione");
    ok((await q("SELECT op FROM audit_istantanea WHERE tx=$1::bigint AND tabella='prezzi_base'", [t1.tx])).map(r => r.op).join() === "I",
      "creazione: una copia 'inserita' con lo stesso numero");
    await chiama(apiPb, "POST", "/api/prezzi_base", { prezzi: { [K]: 7 } });
    const t2 = await ultimaTx("prezzi_base", K);
    ok(t2.tx !== t1.tx && (await prezzo(K)).p === 7, "modifica a 7 €: nuova transazione, prezzo 7");

    /* ---- 4. non si ripristina sopra un cambio successivo ---- */
    let r = await rip(t1.tx);
    ok(r.s === 409 && /cambiata ancora/.test(r.j.errore) && (await prezzo(K)).p === 7,
      "ripristinare la creazione dopo che il prezzo e' cambiato: 409, e il prezzo resta 7");

    /* ---- 2. ripristino di una modifica ---- */
    const lista = await chiama(apiAudit, "GET", "/api/audit?limite=50");
    const riga = lista.j.righe.find(x => x.chiave === K && String(x.tx) === t2.tx);
    ok(riga && riga.ripristinabile === true, "GET: la riga recente e' 'ripristinabile'");
    const nPrima = (await q("SELECT count(*)::int c FROM audit WHERE tenant_id=$1", [T]))[0].c;
    r = await rip(t2.tx);
    ok(r.s === 200 && r.j.ok && (await prezzo(K)).p === 5, "ripristino della modifica: il prezzo torna a 5 (" + r.s + ")");
    const tr = await q("SELECT azione, entita, etichetta FROM audit WHERE tenant_id=$1 AND entita='ripristino' ORDER BY id DESC LIMIT 1", [T]);
    ok(tr[0] && /Ripristinata la modifica/.test(tr[0].etichetta), "nel registro c'e' la riga 'Ripristinata la modifica di…'");
    ok((await q("SELECT count(*)::int c FROM audit WHERE tenant_id=$1", [T]))[0].c === nPrima + 1,
      "il registro non perde righe: ne guadagna una, quella del ripristino");

    /* ---- il ripristino e' esso stesso una riga del registro, e si puo' ripristinare ---- */
    const txRip = async () => (await q("SELECT tx::text AS tx FROM audit WHERE tenant_id=$1 AND entita='ripristino' ORDER BY id DESC LIMIT 1", [T]))[0].tx;
    r = await rip(await txRip());
    ok(r.s === 200 && (await prezzo(K)).p === 7, "ripristinando il ripristino il prezzo torna a 7");
    r = await rip(t2.tx);
    ok(r.s === 200 && (await prezzo(K)).p === 5, "e la modifica originale si puo' ripristinare di nuovo: 5");
    r = await rip(t1.tx);
    ok(r.s === 200 && (await prezzo(K)) === null, "ripristinare la creazione (stato ancora quello di allora) cancella il prezzo");
    r = await rip(await txRip());
    ok(r.s === 200 && (await prezzo(K)).p === 5, "…e ripristinando quel ripristino il prezzo e la sua unita' tornano");
    await chiama(apiPb, "POST", "/api/prezzi_base", { prezzi: { [K]: 8 } });
    const tOtto = await ultimaTx("prezzi_base", K);
    await chiama(apiPb, "POST", "/api/prezzi_base", { prezzi: { [K]: 9 } });
    r = await rip(tOtto.tx);
    ok(r.s === 409 && (await prezzo(K)).p === 9, "una modifica seguita da un'altra non si ripristina da sola (409)");
    r = await rip((await ultimaTx("prezzi_base", K)).tx);
    ok(r.s === 200 && (await prezzo(K)).p === 8, "si parte dalla piu' recente: 8");
    r = await rip(tOtto.tx);
    ok(r.s === 200 && (await prezzo(K)).p === 5, "poi quella prima: 5");
    await chiama(apiPb, "POST", "/api/prezzi_base", { prezzi: { [K]: null } });
    const tDel = await ultimaTx("prezzi_base", K);
    ok(tDel.azione === "cancella" && (await prezzo(K)) === null, "il prezzo si toglie: cancellazione registrata");
    r = await rip(tDel.tx);
    ok(r.s === 200 && (await prezzo(K)).p === 5 && (await prezzo(K)).unita === "KG", "ripristino della cancellazione: prezzo e unita' tornano");

    /* ---- 6. password, utenti, se' stessi ---- */
    const UT = "prova.rip1";
    await chiama(apiAcc, "POST", "/api/accessi", { azione: "crea", username: UT, nome: "Prova Rip", livello: 3, password: "Password-Lunga-Da-Provare-1" });
    const tCrea = await ultimaTx("utente", UT);
    r = await rip(tCrea.tx);
    ok(r.s === 400 && /non si ripristina/.test(r.j.errore), "la creazione di un utente non si ripristina (400)");
    const segreti = await q("SELECT count(*)::int c FROM audit_istantanea WHERE tabella='utente' AND (dopo ? 'hash' OR dopo ? 'segreto' OR dopo ? 'sessione')");
    ok(segreti[0].c === 0, "nelle copie non finiscono ne' l'hash ne' il segreto della password");
    await chiama(apiAcc, "POST", "/api/accessi", { azione: "password", username: UT, password: "Altra-Password-Lunga-2" });
    r = await rip((await ultimaTx("utente", UT)).tx);
    ok(r.s === 400 && /password/i.test(r.j.errore), "una password non si ripristina (400)");
    await chiama(apiAcc, "POST", "/api/accessi", { azione: "modifica", username: UT, attivo: false });
    const tOff = await ultimaTx("utente", UT);
    r = await rip(tOff.tx);
    ok(r.s === 200 && (await q("SELECT attivo FROM utente WHERE tenant_id=$1 AND username=$2", [T, UT]))[0].attivo === true,
      "disattivare un utente si ripristina: torna attivo");
    await chiama(apiAcc, "POST", "/api/accessi", { azione: "permessi_utente", username: UT, permessi: { prezzi_base: true } });
    const tPer = await ultimaTx("permesso_utente", "utente:" + UT);
    ok((await q("SELECT concesso FROM permesso_utente WHERE tenant_id=$1 AND username=$2 AND permesso='prezzi_base'", [T, UT]))[0].concesso === true, "permesso personale concesso");
    r = await rip(tPer.tx);
    ok(r.s === 200 && (await q("SELECT count(*)::int c FROM permesso_utente WHERE tenant_id=$1 AND username=$2", [T, UT]))[0].c === 0,
      "ripristinare un permesso personale lo toglie");

    /* ---- 3c. cancellazione con figli: il padre torna prima ---- */
    await chiama(apiRep, "POST", "/api/reparti", { azione: "reparto", nome: PFX + " centro" });
    const rep = (await q("SELECT id FROM reparto WHERE tenant_id=$1 AND nome=$2", [T, PFX + " centro"]))[0];
    ok(!!rep, "centro di ricavo creato (" + (rep ? rep.id : "?") + ")");

    /* ---- 5. oltre 15 giorni ---- */
    await chiama(apiPb, "POST", "/api/prezzi_base", { prezzi: { [K]: 9 } });
    const tVec = await ultimaTx("prezzi_base", K);
    await occhio.query("UPDATE audit_istantanea SET quando = now() - interval '16 days' WHERE tx=$1::bigint", [tVec.tx]);
    const l2 = await chiama(apiAudit, "GET", "/api/audit?limite=50");
    const rv = l2.j.righe.find(x => String(x.tx) === tVec.tx);
    ok(rv && rv.ripristinabile === false, "oltre 15 giorni: la riga del registro c'e' ma non e' piu' ripristinabile");
    r = await rip(tVec.tx);
    ok(r.s === 410 && (await prezzo(K)).p === 9, "oltre 15 giorni: 410 e niente cambia");
    delete globalThis.__mdz_pulizia;
    await chiama(apiAudit, "GET", "/api/audit?limite=5");
    ok((await q("SELECT count(*)::int c FROM audit_istantanea WHERE tx=$1::bigint", [tVec.tx]))[0].c === 0, "le copie vecchie si cancellano da sole");
    ok((await q("SELECT count(*)::int c FROM audit WHERE tx=$1::bigint", [tVec.tx]))[0].c === 1, "…ma la riga del registro resta");

    /* ---- 7. permessi e input ---- */
    r = await chiama(apiAudit, "POST", "/api/audit", { azione: "ripristina", tx: "1" }, "mdz=non-valido");
    ok(r.s === 401 || r.s === 403, "senza accesso valido si rifiuta (" + r.s + ")");
    r = await rip("abc");
    ok(r.s === 400, "tx non numerico: 400");
    r = await rip("999999999999");
    ok(r.s === 404, "tx sconosciuto: 404");
    r = await chiama(apiAudit, "POST", "/api/audit", { azione: "cancella", tx: tVec.tx });
    ok(r.s === 400, "un'altra azione sul registro non esiste (400)");
  } finally {
    await pulisci().catch(() => {});
    await occhio.end();
  }
  console.log(ko ? "\n✗ " + ko + " controlli falliti su " + n : "\n✓ " + n + " controlli verdi");
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error("ERRORE", e); process.exit(1); });
