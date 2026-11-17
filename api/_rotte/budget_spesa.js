/* MEDUZA · /api/budget_spesa — i BUDGET DI SPESA di un prodotto o di una voce dell'albero di Articoli (D-263).
 *
 *   GET  → { schema_ok, puo_scrivere, budget: [ {livello, voce, importo, chi, quando} ] }
 *   POST { azione: "budget", livello, voce, importo }   scrive il budget (euro AL MESE) di quella voce; importo null/vuoto = lo toglie
 *        → { ok, …lo stato di GET }
 *
 * LEGGERE basta «contabili» (il budget si confronta con la spesa, che sta nei dati contabili); SCRIVERE vuole «prezzi_base» (e' una scelta condivisa di Articoli, come il
 * benchmark). Le regole (livelli, voce, importo) stanno in src/budget_spesa.js, le stesse del browser: qui si ricontrolla tutto. Ogni scrittura ha la sua riga di registro
 * (audit) nella STESSA transazione e la copia per il ripristino dal trigger (D-202). Il tenant e' quello della sessione (D-165). Senza la tabella (schema non ancora applicato
 * dal Pi) GET risponde 200 con `schema_ok: false` e la scrittura 503. Tetto: 3.000 budget per locale.
 */
"use strict";
const A = require("../_lib/auth.js");
const P = require("../_lib/permessi.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");
const BS = require("../../src/budget_spesa.js");

const MAX_BUDGET = 3000;
const manca = e => !!e && (e.code === "42P01" || /relation .* does not exist/i.test(String(e.message || "")));
const eur = v => String(Number(v).toFixed(2)).replace(".", ",") + " € al mese";

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "";
    req.on("data", c => { d += c; if (d.length > 16384) { req.destroy(); ko(new Error("troppo grande")); } });
    req.on("end", () => ok(d));
    req.on("error", ko);
  });
}

async function leggiStato(db, tenant) {
  const r = await db.query("SELECT livello, voce, importo, chi, quando FROM budget_spesa WHERE tenant_id=$1 ORDER BY livello, voce", [tenant]);
  return { schema_ok: true, budget: r.rows.map(x => ({ livello: x.livello, voce: x.voce, importo: Number(x.importo), chi: x.chi, quando: x.quando })) };
}

async function budget(cli, tenant, sess, c) {
  const v = BS.valida(c);
  if (v.errore) throw new DB.Rifiuto(400, v.errore);
  const livello = v.togli ? v.livello : v.budget.livello, voce = v.togli ? v.voce : v.budget.voce;
  const etichetta = BS.NOME_LIVELLO[livello] + " · " + voce;
  const chiave = livello + "|" + voce;
  const prima = (await cli.query("SELECT importo FROM budget_spesa WHERE tenant_id=$1 AND livello=$2 AND voce=$3 FOR UPDATE", [tenant, livello, voce])).rows[0];
  if (v.togli) {
    if (!prima) return;                                                       // niente da togliere: nessuna riga di registro
    await cli.query("DELETE FROM budget_spesa WHERE tenant_id=$1 AND livello=$2 AND voce=$3", [tenant, livello, voce]);
    await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "budget_spesa", chiave, etichetta, campi: { budget: { da: eur(prima.importo), a: null } } });
    return;
  }
  if (!prima) {
    const n = Number((await cli.query("SELECT count(*)::int AS n FROM budget_spesa WHERE tenant_id=$1", [tenant])).rows[0].n);
    if (n >= MAX_BUDGET) throw new DB.Rifiuto(400, "troppi budget (al massimo " + MAX_BUDGET + "): togline qualcuno");
    await cli.query("INSERT INTO budget_spesa (tenant_id, livello, voce, importo, chi) VALUES ($1,$2,$3,$4,$5)", [tenant, livello, voce, v.budget.importo, sess.utente || "?"]);
    await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "budget_spesa", chiave, etichetta, campi: { budget: { da: null, a: eur(v.budget.importo) } } });
    return;
  }
  if (Number(prima.importo) === v.budget.importo) return;                     // stesso importo: niente da scrivere
  await cli.query("UPDATE budget_spesa SET importo=$4, chi=$5, quando=now() WHERE tenant_id=$1 AND livello=$2 AND voce=$3", [tenant, livello, voce, v.budget.importo, sess.utente || "?"]);
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "budget_spesa", chiave, etichetta, campi: { budget: { da: eur(prima.importo), a: eur(v.budget.importo) } } });
}

module.exports = async function budgetSpesa(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  const metodi = ["GET", "HEAD", "POST"];
  if (!metodi.includes(req.method)) { res.setHeader("Allow", metodi.join(", ")); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "contabili");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const puoScrivere = P.puo(acc.sess, "prezzi_base");
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale;

  if (req.method === "GET" || req.method === "HEAD") {
    let stato;
    try { stato = await leggiStato(p, tenant); }
    catch (e) {
      if (!manca(e)) { console.error("budget_spesa GET:", e && e.message); return male(502, "database non raggiungibile"); }
      stato = { schema_ok: false, budget: [] };
    }
    res.statusCode = 200;
    return req.method === "HEAD" ? res.end() : res.end(JSON.stringify(Object.assign({ puo_scrivere: puoScrivere }, stato)));
  }

  if (!puoScrivere) return male(403, "non autorizzato: il tuo livello non puo' scrivere i budget di spesa");
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) return male(415, "serve Content-Type: application/json");
  let c;
  try { c = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido o troppo grande"); }
  if (!c || typeof c !== "object" || Array.isArray(c)) return male(400, "body non valido");
  if (c.azione !== "budget") return male(400, "azione non riconosciuta");
  let stato;
  try {
    stato = await DB.transazione(p, async (cli) => { await budget(cli, tenant, acc.sess, c); return leggiStato(cli, tenant); });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    if (manca(e)) return male(503, "i budget di spesa non sono ancora disponibili: manca lo schema sul database (lo applica il Pi)");
    console.error("budget_spesa POST:", e && e.message);
    return male(502, "salvataggio non riuscito: non è stato cambiato nulla");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify(Object.assign({ ok: true, puo_scrivere: true }, stato)));
};

module.exports.leggiStato = leggiStato;
