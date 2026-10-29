/* MEDUZA · check_audit.js — "tutto tracciato" è un fatto o una speranza? (D-074)
 *
 * Gira SOLO sul Postgres LOCALE del Pi (DATABASE_URL_LOCAL), mai su Neon: scrive e
 * cancella righe di prova. Chiama gli handler veri di api/ con una richiesta finta, poi
 * guarda la tabella `audit` da un'ALTRA connessione — cioe' vede solo cio' che e' stato
 * confermato con un COMMIT.
 *
 * ============================ COSA PRETENDE, E PERCHE' ============================
 *
 * 1. OGNI SCRITTURA LASCIA UNA RIGA. Creare, modificare e cancellare una scheda; scrivere
 *    e togliere un prezzo di riferimento. Se un'azione passa senza traccia, la promessa
 *    "si sa sempre chi ha fatto cosa" e' falsa proprio per quell'azione.
 *
 * 2. LA TRACCIA MUORE COL DATO. E' il test che conta davvero, e l'unico modo di provarlo
 *    e' far FALLIRE una scrittura a transazione aperta: un PUT rifiutato per lotto
 *    duplicato. Se dopo il rollback restasse una riga di audit, il registro racconterebbe
 *    una modifica che non e' mai avvenuta — peggio di nessun registro, perche' verrebbe
 *    creduto. Il contrario (dato scritto, traccia persa) lo copre il punto 1.
 *
 * 3. IL DELTA E' QUELLO VERO. Un campo rispedito identico non e' una modifica: se `nome`
 *    comparisse nel delta a ogni salvataggio, "cosa ha cambiato" diventerebbe rumore e
 *    nessuno lo leggerebbe piu'. E un cambio reale deve comparire con `da` e `a` giusti.
 *
 * 4. NESSUNA PASSWORD, MAI. Si cambia una password vera e si pretende che nella tabella
 *    non compaia ne' il valore ne' l'hash: un audit leggibile che contiene credenziali e'
 *    un secondo posto da cui rubarle. Si pretende anche che il cambio sia REGISTRATO
 *    (mascherato), altrimenti "nessuna password nell'audit" si otterrebbe non tracciando.
 *
 * 5. IL FUSO NON INVENTA MODIFICHE. `data_prep` e' una colonna `date`: Postgres la
 *    restituisce come Date a mezzanotte locale, e un confronto via toISOString() a est di
 *    Greenwich la sposta al giorno prima. Salvare senza toccare la data non deve produrre
 *    nessuna riga di audit.
 *
 * Uso: set -a && . ./.env.local && set +a && node scripts/check_audit.js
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
const SEGRETO = "segreto-di-prova-solo-locale-0123456789abcdef";
process.env.MEDUZA_USER = "assistenza";
process.env.MEDUZA_PASS_HASH = A.hashPassword("x");
process.env.MEDUZA_COOKIE_SECRET = SEGRETO;
process.env.MEDUZA_TENANT = "meduza";
const COOKIE = A.COOKIE + "=" + A.cookieEnv(A.config(process.env));

const apiPut = require(path.join(ROOT, "api", "_rotte", "preparazione.js"));
const apiPost = require(path.join(ROOT, "api", "_rotte", "preparazioni.js"));
const apiPb = require(path.join(ROOT, "api", "_rotte", "prezzi_base.js"));
const apiAcc = require(path.join(ROOT, "api", "_rotte", "accessi.js"));
const apiAudit = require(path.join(ROOT, "api", "_rotte", "audit.js"));

let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

function chiama(fn, method, url, body) {
  return new Promise((fatto) => {
    const req = { method, url, headers: { cookie: COOKIE, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body), on() {} };
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k] = v; },
      end(x) { let j = null; try { j = JSON.parse(x || "null"); } catch {} fatto({ s: this.statusCode, j }); } };
    fn(req, res).catch(e => fatto({ s: 599, j: { errore: String(e) } }));
  });
}

(async () => {
  const occhio = new Pool({ connectionString: URL_LOCALE, max: 1 });
  const T = "meduza";
  const PFX = "__AUDIT_PROVA__";
  const UT = "prova.audit.tmp";
  const PASSWORD = "Password-Da-Non-Trovare-42";

  /* Le righe di audit non si cancellano dall'applicazione (append-only): la pulizia di un
     test e' l'unico posto in cui si tocca la tabella, e si fa da qui, per prefisso. */
  const pulisci = async () => {
    await occhio.query("DELETE FROM preparazione WHERE tenant_id=$1 AND nome LIKE $2", [T, PFX + "%"]);
    await occhio.query("DELETE FROM prezzi_base WHERE tenant_id=$1 AND chiave LIKE $2", [T, PFX + "%"]);
    await occhio.query("DELETE FROM utente WHERE tenant_id=$1 AND username=$2", [T, UT]);
    await occhio.query(
      "DELETE FROM audit WHERE tenant_id=$1 AND (etichetta LIKE $2 OR chiave LIKE $2 OR chiave=$3)",
      [T, PFX + "%", UT]);
  };
  const tracce = async (entita, chiave) => (await occhio.query(
    "SELECT chi, fonte, livello, azione, entita, chiave, etichetta, campi FROM audit "
    + "WHERE tenant_id=$1 AND entita=$2 AND chiave=$3 ORDER BY id", [T, entita, String(chiave)])).rows;

  await pulisci();
  try {
    /* ---- 1a. creazione ---- */
    const c = await chiama(apiPost, "POST", "/api/preparazioni",
      { nome: PFX + " A", data_prep: "2026-09-30", ingredienti: [{ descrizione: "sale", qty: 1, unita: "KG" }] });
    ok(c.s === 201, "POST scheda -> 201 (" + c.s + ")");
    const id = c.j.id;
    let t = await tracce("preparazione", id);
    ok(t.length === 1 && t[0].azione === "crea" && t[0].chi === "assistenza" && t[0].fonte === "env"
      && t[0].livello === 1 && t[0].etichetta === PFX + " A",
      "creazione: una riga 'crea' con chi, fonte e livello di chi l'ha fatta");
    ok(t[0].campi && t[0].campi.lotto_interno && t[0].campi.lotto_interno.a === c.j.lotto_interno,
      "creazione: il lotto assegnato è nella traccia");
    const chiRiga = (await occhio.query(
      "SELECT chi, modificato_da FROM preparazione WHERE tenant_id=$1 AND id=$2", [T, id])).rows[0];
    ok(chiRiga.chi === "assistenza" && chiRiga.modificato_da === "assistenza",
      "creazione: `chi` e `modificato_da` scritti sulla riga stessa (per gli elenchi)");

    /* ---- 3. delta vero: campo identico non è una modifica ---- */
    let g = await chiama(apiPut, "GET", "/api/preparazione?id=" + id);
    ok(g.j.scheda.modificato_da === "assistenza", "GET dettaglio: porta `modificato_da`");
    const r0 = await chiama(apiPut, "PUT", "/api/preparazione?id=" + id,
      { nome: PFX + " A", versione: g.j.scheda.versione });
    t = await tracce("preparazione", id);
    ok(r0.s === 200 && t.length === 1,
      "PUT che rispedisce lo STESSO nome: 200 e NESSUNA riga di audit in più (" + t.length + ")");

    /* ---- 5. il fuso non inventa modifiche ---- */
    g = await chiama(apiPut, "GET", "/api/preparazione?id=" + id);
    const rData = await chiama(apiPut, "PUT", "/api/preparazione?id=" + id,
      { data_prep: g.j.scheda.data_prep, versione: g.j.scheda.versione });
    t = await tracce("preparazione", id);
    ok(rData.s === 200 && t.length === 1,
      "PUT che rispedisce la STESSA data_prep: nessuna riga (il fuso non inventa modifiche)");

    /* ---- 3b. modifica vera: da -> a ---- */
    g = await chiama(apiPut, "GET", "/api/preparazione?id=" + id);
    const r1 = await chiama(apiPut, "PUT", "/api/preparazione?id=" + id,
      { nome: PFX + " A2", conservazione: "-18", versione: g.j.scheda.versione });
    t = await tracce("preparazione", id);
    const mod = t[t.length - 1];
    ok(r1.s === 200 && t.length === 2 && mod.azione === "modifica"
      && mod.campi.nome.da === PFX + " A" && mod.campi.nome.a === PFX + " A2"
      && mod.campi.conservazione.da === "+2" && mod.campi.conservazione.a === "-18",
      "modifica: una riga con da -> a dei soli campi cambiati");

    /* ---- 1b. ingredienti sostituiti: il conteggio cambia ---- */
    g = await chiama(apiPut, "GET", "/api/preparazione?id=" + id);
    await chiama(apiPut, "PUT", "/api/preparazione?id=" + id, {
      versione: g.j.scheda.versione,
      ingredienti: [{ descrizione: "sale", qty: 1 }, { descrizione: "acqua", qty: 2 }] });
    t = await tracce("preparazione", id);
    const mi = t[t.length - 1];
    ok(mi.campi && mi.campi.ingredienti && mi.campi.ingredienti.da === 1 && mi.campi.ingredienti.a === 2,
      "ingredienti riscritti: la traccia dice quante righe c'erano e quante ce ne sono");

    /* ---- 2. LA TRACCIA MUORE COL DATO (il test che conta) ---- */
    const altra = await chiama(apiPost, "POST", "/api/preparazioni",
      { nome: PFX + " B", data_prep: "2026-09-30" });
    const primaN = (await tracce("preparazione", id)).length;
    const nomePrima = (await occhio.query(
      "SELECT nome FROM preparazione WHERE tenant_id=$1 AND id=$2", [T, id])).rows[0].nome;
    const rKo = await chiama(apiPut, "PUT", "/api/preparazione?id=" + id,
      { nome: PFX + " MAI SCRITTO", lotto_interno: altra.j.lotto_interno });
    const dopoN = (await tracce("preparazione", id)).length;
    const nomeDopo = (await occhio.query(
      "SELECT nome FROM preparazione WHERE tenant_id=$1 AND id=$2", [T, id])).rows[0].nome;
    ok(rKo.s === 409 && nomeDopo === nomePrima && dopoN === primaN,
      "PUT rifiutato a transazione aperta: né il dato né la traccia (" + primaN + "->" + dopoN + ")");
    const fantasma = (await occhio.query(
      "SELECT count(*)::int c FROM audit WHERE tenant_id=$1 AND campi::text LIKE $2", [T, "%MAI SCRITTO%"])).rows[0].c;
    ok(fantasma === 0, "nessuna traccia di una modifica annullata: il registro non racconta cose mai avvenute");

    /* ---- 1c. cancellazione ---- */
    const rDel = await chiama(apiPut, "DELETE", "/api/preparazione?id=" + id);
    t = await tracce("preparazione", id);
    ok(rDel.s === 200 && t[t.length - 1].azione === "cancella",
      "cancellazione: la traccia resta anche se la scheda non c'è più");

    /* ---- 1d. prezzi di riferimento ---- */
    const K = PFX + "|FORNITORE|KG";
    await chiama(apiPb, "POST", "/api/prezzi_base", { prezzi: { [K]: 5 }, unita: { [K]: "KG" } });
    let tp = await tracce("prezzi_base", K);
    ok(tp.length === 1 && tp[0].azione === "crea" && tp[0].campi.prezzo.a === 5,
      "prezzo di riferimento nuovo: traccia 'crea' col valore");
    await chiama(apiPb, "POST", "/api/prezzi_base", { prezzi: { [K]: 7 } });
    tp = await tracce("prezzi_base", K);
    ok(tp.length === 2 && tp[1].campi.prezzo.da === 5 && tp[1].campi.prezzo.a === 7,
      "prezzo cambiato: da 5 a 7, e chi l'ha fatto");
    await chiama(apiPb, "POST", "/api/prezzi_base", { prezzi: { [K]: 7 } });
    tp = await tracce("prezzi_base", K);
    ok(tp.length === 2, "stesso prezzo rispedito: nessuna riga in più (" + tp.length + ")");
    const pbChi = (await occhio.query(
      "SELECT chi FROM prezzi_base WHERE tenant_id=$1 AND chiave=$2", [T, K])).rows[0].chi;
    ok(pbChi === "assistenza", "prezzi_base.chi: l'ultima mano è sulla riga stessa");
    await chiama(apiPb, "POST", "/api/prezzi_base", { prezzi: { [K]: null } });
    tp = await tracce("prezzi_base", K);
    ok(tp[tp.length - 1].azione === "cancella", "prezzo togliato: traccia 'cancella'");

    /* ---- 4. NESSUNA PASSWORD, MAI ---- */
    const cu = await chiama(apiAcc, "POST", "/api/accessi",
      { azione: "crea", username: UT, nome: "Prova Audit", livello: 3, password: PASSWORD });
    ok(cu.s === 200, "creazione utente -> 200 (" + cu.s + ")");
    const pu = await chiama(apiAcc, "POST", "/api/accessi",
      { azione: "password", username: UT, password: PASSWORD + "-nuova" });
    ok(pu.s === 200, "cambio password -> 200 (" + pu.s + ")");
    const tu = await tracce("utente", UT);
    ok(tu.length === 2 && tu[0].azione === "crea" && tu[1].campi.password,
      "utente: creazione e cambio password sono REGISTRATI (" + tu.length + " righe)");
    const hash = (await occhio.query(
      "SELECT hash, segreto FROM utente WHERE tenant_id=$1 AND username=$2", [T, UT])).rows[0];
    const sporche = (await occhio.query(
      `SELECT count(*)::int c FROM audit WHERE tenant_id=$1
         AND (campi::text LIKE $2 OR campi::text LIKE $3 OR campi::text LIKE $4 OR campi::text LIKE '%scrypt$%')`,
      [T, "%" + PASSWORD + "%", "%" + hash.hash.slice(0, 24) + "%", "%" + String(hash.segreto).slice(0, 24) + "%"]))
      .rows[0].c;
    ok(sporche === 0, "nella tabella audit non c'è la password, né il suo hash, né la copia cifrata");
    ok(tu[1].campi.password.da === "***" && tu[1].campi.password.a === "***",
      "il cambio password compare mascherato: si sa CHE è cambiata, non il valore");

    /* ---- modifica utente: solo i campi davvero cambiati ---- */
    await chiama(apiAcc, "POST", "/api/accessi", { azione: "modifica", username: UT, nome: "Prova Audit", livello: 2 });
    const tu2 = await tracce("utente", UT);
    const ultimo = tu2[tu2.length - 1];
    ok(ultimo.campi.livello && ultimo.campi.livello.da === 3 && ultimo.campi.livello.a === 2
      && !ultimo.campi.nome,
      "modifica utente: il livello cambiato è nel delta, il nome rispedito identico no");

    /* ---- permessi ---- */
    await chiama(apiAcc, "POST", "/api/accessi", { azione: "permessi", livello: 3, permessi: { contabili: true } });
    const tperm = await tracce("permesso", "livello:3");
    ok(tperm.length >= 1 && tperm[tperm.length - 1].campi.contabili.a === true,
      "permesso concesso a un livello: tracciato con chi l'ha deciso");
    const nPrima = (await tracce("permesso", "livello:3")).length;
    await chiama(apiAcc, "POST", "/api/accessi", { azione: "permessi", livello: 3, permessi: { contabili: true } });
    ok((await tracce("permesso", "livello:3")).length === nPrima,
      "riconcedere un permesso già concesso: nessuna riga in più");

    /* ---- il registro si legge, e solo dal livello 1 ---- */
    const reg = await chiama(apiAudit, "GET", "/api/audit?entita=utente&chiave=" + UT);
    ok(reg.s === 200 && Array.isArray(reg.j.righe) && reg.j.righe.length >= 2,
      "GET /api/audit: lo storico di una cosa precisa si legge (" + reg.s + ")");
    /* D-202: il POST esiste solo per RIPRISTINARE (azione "ripristina"); il registro in se' non si scrive ne' si corregge */
    const scritto = await chiama(apiAudit, "POST", "/api/audit", {});
    ok(scritto.s === 400, "POST /api/audit senza l'azione di ripristino -> 400: nessuna riga si inserisce a mano");
    const scritto2 = await chiama(apiAudit, "POST", "/api/audit", { azione: "inserisci", chi: "x", entita: "utente", chiave: "k" });
    ok(scritto2.s === 400, "POST /api/audit con un'azione inventata -> 400");
    for (const m of ["PUT", "DELETE", "PATCH"]) {
      const r = await chiama(apiAudit, m, "/api/audit", {});
      ok(r.s === 405, m + " /api/audit -> 405: le righe del registro non si correggono ne' si cancellano");
    }
    const brutta = await chiama(apiAudit, "GET", "/api/audit?entita=fantasia");
    ok(brutta.s === 400, "entita inventata -> 400, non una vista vuota che sembra 'nessuna modifica'");
  } finally {
    await pulisci();
    await occhio.end();
    const DB = require(path.join(ROOT, "api", "_lib", "db.js"));
    const pw = DB.pool(); if (pw) await pw.end();
  }
  console.log(ko ? "\nAUDIT KO — " + ko + "/" + n : "\nAUDIT OK — " + n + " asserzioni");
  process.exit(ko ? 1 : 0);
})();
