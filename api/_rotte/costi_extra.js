/* MEDUZA · /api/costi_extra — i costi che non passano dal cassetto fiscale (D-242): assicurazioni, commissioni POS, fatture estere, carte di credito,
 * fitto, imposte e tasse, rimborsi km...
 *
 *   GET  → { schema_ok, costi: [ {id, descrizione, importo, frequenza, inizio, fine, giorno, tipo, voce, natura, fornitore, nota, chi, quando} ] }
 *   POST { azione: "costo", id?, descrizione, importo, frequenza, inizio, fine?, giorno?, tipo, voce?, natura?, fornitore?, nota? }   crea (senza id) o modifica
 *   POST { azione: "costo-elimina", id }
 *        → { ok, …lo stato di GET }
 *
 * Le regole (importo, date, frequenza) stanno in src/costi_extra.js: la stessa funzione `valida` gira nel browser e qui. Il server non si fida del
 * browser: ricontrolla tutto. LEGGERE basta «contabili»: i costi sono dentro il Conto economico e dentro l'EBITDA, e chi vede quei numeri deve vedere gli
 * STESSI costi (se no due persone leggerebbero due EBITDA diversi). SCRIVERE vuole «costi_extra», spento di partenza. Ogni scrittura ha la sua riga di
 * registro (audit) nella STESSA transazione e la copia per il ripristino dal trigger (D-202). Il tenant e' quello della sessione (D-165).
 * Senza la tabella (schema non ancora applicato dal Pi) GET risponde 200 con `schema_ok: false` e la pagina si apre in sola lettura.
 */
"use strict";
const A = require("../_lib/auth.js");
const P = require("../_lib/permessi.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");
const CE = require("../../src/costi_extra.js");

const MAX_COSTI = 2000;
const manca = e => !!e && (e.code === "42P01" || /relation .* does not exist/i.test(String(e.message || "")));
const CTRL = /[\u0000-\u001f\u007f]/;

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
  const r = await db.query(
    `SELECT id, descrizione, importo, frequenza, to_char(inizio,'YYYY-MM-DD') AS inizio, to_char(fine,'YYYY-MM-DD') AS fine, giorno, tipo, voce, natura,
            fornitore, nota, chi, quando FROM costo_extra WHERE tenant_id=$1 ORDER BY inizio DESC, id DESC`, [tenant]);
  return { schema_ok: true, costi: r.rows.map(x => Object.assign({}, x, { id: Number(x.id), importo: Number(x.importo), giorno: x.giorno == null ? null : Number(x.giorno) })) };
}

const leggibile = c => c ? c.descrizione + " · " + String(Number(c.importo)).replace(".", ",") + " € " + (CE.NOME_FREQ[c.frequenza] || c.frequenza)
  + " dal " + c.inizio + (c.fine ? " al " + c.fine : "") : "—";

async function costo(cli, tenant, sess, c) {
  const v = CE.valida(c);
  if (v.errore) throw new DB.Rifiuto(400, v.errore);
  const x = v.costo;
  let fornitore = null;
  if (c.fornitore != null && String(c.fornitore).trim() !== "") {
    fornitore = String(c.fornitore).trim().replace(/\s+/g, " ");
    if (fornitore.length > 300 || CTRL.test(fornitore)) throw new DB.Rifiuto(400, "fornitore: al massimo 300 caratteri");
  }
  const campi = [x.descrizione, x.importo, x.frequenza, x.inizio, x.fine, x.giorno, x.tipo, x.voce, x.natura, fornitore, x.nota];
  if (c.id == null) {
    const n = Number((await cli.query("SELECT count(*)::int AS n FROM costo_extra WHERE tenant_id=$1", [tenant])).rows[0].n);
    if (n >= MAX_COSTI) throw new DB.Rifiuto(400, "troppi costi registrati (al massimo " + MAX_COSTI + ")");
    const r = await cli.query(
      `INSERT INTO costo_extra (tenant_id, descrizione, importo, frequenza, inizio, fine, giorno, tipo, voce, natura, fornitore, nota, chi)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`, [tenant].concat(campi, [sess.utente || "?"]));
    const id = Number(r.rows[0].id);
    await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "costo_extra", chiave: String(id), etichetta: x.descrizione,
      campi: { costo: { da: null, a: leggibile(Object.assign({}, x, { importo: x.importo })) } } });
    return { id };
  }
  const id = Number(c.id);
  if (!Number.isInteger(id) || id < 1) throw new DB.Rifiuto(400, "costo non valido");
  const prima = (await cli.query(
    `SELECT descrizione, importo, frequenza, to_char(inizio,'YYYY-MM-DD') AS inizio, to_char(fine,'YYYY-MM-DD') AS fine FROM costo_extra WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenant, id])).rows[0];
  if (!prima) throw new DB.Rifiuto(404, "costo non trovato");
  await cli.query(
    `UPDATE costo_extra SET descrizione=$3, importo=$4, frequenza=$5, inizio=$6, fine=$7, giorno=$8, tipo=$9, voce=$10, natura=$11, fornitore=$12, nota=$13, chi=$14, quando=now()
      WHERE tenant_id=$1 AND id=$2`, [tenant, id].concat(campi, [sess.utente || "?"]));
  const da = leggibile(prima), a = leggibile(x);
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "costo_extra", chiave: String(id), etichetta: x.descrizione, campi: { costo: { da, a } } });
  return { id };
}

async function costoElimina(cli, tenant, sess, c) {
  const id = Number(c.id);
  if (!Number.isInteger(id) || id < 1) throw new DB.Rifiuto(400, "costo non valido");
  const r = await cli.query(
    `DELETE FROM costo_extra WHERE tenant_id=$1 AND id=$2 RETURNING descrizione, importo, frequenza, to_char(inizio,'YYYY-MM-DD') AS inizio, to_char(fine,'YYYY-MM-DD') AS fine`, [tenant, id]);
  if (!r.rows.length) throw new DB.Rifiuto(404, "costo non trovato");
  await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "costo_extra", chiave: String(id), etichetta: r.rows[0].descrizione, campi: { costo: { da: leggibile(r.rows[0]), a: null } } });
  return { id };
}

module.exports = async function costiExtra(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  const metodi = ["GET", "HEAD", "POST"];
  if (!metodi.includes(req.method)) { res.setHeader("Allow", metodi.join(", ")); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "contabili");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const puoScrivere = P.puo(acc.sess, "costi_extra");
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale;

  if (req.method === "GET" || req.method === "HEAD") {
    let stato;
    try { stato = await leggiStato(p, tenant); }
    catch (e) {
      if (!manca(e)) { console.error("costi_extra GET:", e && e.message); return male(502, "database non raggiungibile"); }
      stato = { schema_ok: false, costi: [] };
    }
    res.statusCode = 200;
    return req.method === "HEAD" ? res.end() : res.end(JSON.stringify(Object.assign({ puo_scrivere: puoScrivere }, stato)));
  }

  if (!puoScrivere) return male(403, "non autorizzato: serve il permesso «Costi fuori fattura — registrare»");
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) return male(415, "serve Content-Type: application/json");
  let c;
  try { c = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido o troppo grande"); }
  if (!c || typeof c !== "object" || Array.isArray(c)) return male(400, "body non valido");
  const AZ = { costo, "costo-elimina": costoElimina };
  const fn = Object.prototype.hasOwnProperty.call(AZ, c.azione) ? AZ[c.azione] : null;
  if (!fn) return male(400, "azione non riconosciuta");
  let stato;
  try {
    stato = await DB.transazione(p, async (cli) => { await fn(cli, tenant, acc.sess, c); return leggiStato(cli, tenant); });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    if (manca(e)) return male(503, "i costi extra non sono ancora disponibili: manca lo schema sul database (lo applica il Pi)");
    console.error("costi_extra POST:", e && e.message);
    return male(502, "salvataggio non riuscito: non è stato cambiato nulla");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify(Object.assign({ ok: true, puo_scrivere: true }, stato)));
};

module.exports.leggiStato = leggiStato;
