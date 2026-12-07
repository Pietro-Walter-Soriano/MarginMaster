/* D-315 — registra merce ricevuta a costo zero, senza creare fatture. */
"use strict";
const A = require("../_lib/auth.js");
const P = require("../_lib/permessi.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");
const { dataOk } = require("../../src/ordini_servizio.js");

const LEGGI = "SELECT id, descrizione, fornitore, to_char(data,'YYYY-MM-DD') AS data, unita, quantita FROM omaggio_articolo";
const normalizza = r => ({ ...r, quantita: Number(r.quantita) });
async function leggi(db, tenant) {
  const r = await db.query(LEGGI + " WHERE tenant_id=$1 ORDER BY data DESC, id DESC", [tenant]);
  return r.rows.map(normalizza);
}
const testoOk = (s, max) => typeof s === "string" && s.trim() && s.length <= max && !s.includes("\u0000");
function valida(c) {
  if (!c || !["crea", "togli"].includes(c.azione)) return "Azione non valida";
  if (c.azione === "togli") return Number.isInteger(c.id) && c.id > 0 && c.id <= 2147483647 ? null : "Omaggio non valido";
  if (!testoOk(c.descrizione, 500) || !testoOk(c.fornitore, 250)) return "Seleziona un articolo di fattura";
  const oggi = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  if (!dataOk(c.data) || c.data > oggi) return "Indica una data di ricezione valida, non futura";
  if (!testoOk(c.unita, 30) || /[\x00-\x1f\x7f]/.test(c.unita) || /^(fattura|\(non indicata\))$/i.test(c.unita.trim())) return "Indica un’unità di misura valida";
  const q = c.quantita;
  if (typeof q !== "number" || !(q >= 0.0001 && q <= 1000000) || Math.abs(Math.round(q * 1e4) / 1e4 - q) > 1e-10)
    return "Indica una quantità positiva, con al massimo quattro decimali";
  return null;
}
async function scrivi(cli, tenant, sess, c) {
  let r;
  if (c.azione === "crea") {
    r = (await cli.query("INSERT INTO omaggio_articolo (tenant_id, descrizione, fornitore, data, unita, quantita) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
      [tenant, c.descrizione, c.fornitore, c.data, c.unita.trim(), c.quantita])).rows[0];
    r = { id: r.id, descrizione: c.descrizione, fornitore: c.fornitore, data: c.data, unita: c.unita.trim(), quantita: c.quantita };
  } else {
    r = (await cli.query("DELETE FROM omaggio_articolo WHERE tenant_id=$1 AND id=$2 RETURNING id, descrizione, fornitore, to_char(data,'YYYY-MM-DD') AS data, unita, quantita", [tenant, c.id])).rows[0];
    if (!r) throw new DB.Rifiuto(404, "Omaggio non trovato");
  }
  const campi = {};
  for (const k of ["data", "fornitore", "unita", "quantita"]) campi[k] = c.azione === "crea" ? { da: null, a: r[k] } : { da: r[k], a: null };
  await AUD.scrivi(cli, tenant, sess, { azione: c.azione === "crea" ? "crea" : "cancella", entita: "omaggio_articolo", chiave: r.id, etichetta: r.descrizione, campi });
  return c.azione === "crea" ? { omaggio: normalizza(r) } : { tolto: r.id };
}

module.exports = async function omaggiArticolo(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const risp = (codice, j) => { res.statusCode = codice; return res.end(JSON.stringify(j)); };
  const male = (codice, errore) => risp(codice, { errore });
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return male(405, "Metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "contabili");
  if (!acc.sess) return male(acc.codice, acc.errore);
  if (!P.puo(acc.sess, "prezzi_base")) return male(403, "Non puoi registrare omaggi");
  if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) return male(415, "Serve Content-Type: application/json");
  let c;
  try {
    if (req.body != null) c = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    else {
      let testo = "";
      for await (const chunk of req) { testo += chunk; if (testo.length > 8192) return male(413, "Richiesta troppo grande"); }
      c = JSON.parse(testo);
    }
  } catch { return male(400, "JSON non valido"); }
  const errore = valida(c);
  if (errore) return male(400, errore);
  const p = DB.pool();
  if (!p) return male(503, "Database non configurato");
  try {
    const esito = await DB.transazione(p, cli => scrivi(cli, acc.sess.locale, acc.sess, c));
    return risp(200, { ok: true, ...esito });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    if (e.code === "42P01") return male(503, "Gli omaggi richiedono l’aggiornamento del database");
    console.error("omaggi_articolo POST:", e.message);
    return male(502, "Salvataggio non riuscito");
  }
};
module.exports.leggi = leggi;