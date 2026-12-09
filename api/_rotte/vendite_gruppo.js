/* D-348 — categoria scelta a mano per una voce di cassa del Registro di cassa (solo livello 1). */
"use strict";
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");
const { chiaveCassa, gruppiScelta, haMenu } = require("../_lib/vendite_menu.js");

const NON_ABBINATE = "Non abbinate al menù";
const testoOk = (s, max) => typeof s === "string" && s.trim() && s.length <= max && !/[\x00-\x1f\x7f]/.test(s);

module.exports = async function venditeGruppo(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const risp = (codice, j) => { res.statusCode = codice; return res.end(JSON.stringify(j)); };
  const male = (codice, errore) => risp(codice, { errore });
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return male(405, "Metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "cassa");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const s = acc.sess, tenant = s.locale;
  if (s.livello !== 1 || s.fonte === "chat" || !tenant || req.headers["sec-fetch-site"] === "cross-site") return male(403, "Riservato agli amministratori");
  if (!haMenu(tenant)) return male(404, "Nessun listino per questo locale");
  if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) return male(415, "Serve Content-Type: application/json");
  let c;
  try {
    if (req.body != null) c = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    else {
      let testo = "";
      for await (const chunk of req) { testo += chunk; if (testo.length > 4096) return male(413, "Richiesta troppo grande"); }
      c = JSON.parse(testo);
    }
  } catch { return male(400, "JSON non valido"); }
  if (!c || !["sposta", "ripristina"].includes(c.azione) || !testoOk(c.nome, 300)) return male(400, "Richiesta non valida");
  const chiave = chiaveCassa(c.nome);
  if (!chiave) return male(400, "Nome non valido");
  if (c.azione === "sposta" && !gruppiScelta(tenant).includes(c.gruppo)) return male(400, "Categoria non valida");
  const p = DB.pool();
  if (!p) return male(503, "Database non configurato");
  try {
    const esito = await DB.transazione(p, async cli => {
      const prima = (await cli.query("SELECT gruppo FROM cassa_voce_gruppo WHERE tenant_id=$1 AND chiave=$2", [tenant, chiave])).rows[0];
      if (c.azione === "ripristina") {
        if (!prima) return { gruppo: null };
        await cli.query("DELETE FROM cassa_voce_gruppo WHERE tenant_id=$1 AND chiave=$2", [tenant, chiave]);
        await AUD.scrivi(cli, tenant, s, { azione: "cancella", entita: "cassa_voce_gruppo", chiave, etichetta: c.nome.trim(), campi: { gruppo: { da: prima.gruppo, a: null } } });
        return { gruppo: null };
      }
      if (prima && prima.gruppo === c.gruppo) return { gruppo: c.gruppo };
      await cli.query(`INSERT INTO cassa_voce_gruppo (tenant_id, chiave, nome, gruppo, chi, quando) VALUES ($1,$2,$3,$4,$5, now())
        ON CONFLICT (tenant_id, chiave) DO UPDATE SET gruppo = EXCLUDED.gruppo, nome = EXCLUDED.nome, chi = EXCLUDED.chi, quando = now()`,
        [tenant, chiave, c.nome.trim(), c.gruppo, s.utente || "?"]);
      await AUD.scrivi(cli, tenant, s, { azione: prima ? "modifica" : "crea", entita: "cassa_voce_gruppo", chiave, etichetta: c.nome.trim(), campi: { gruppo: { da: prima ? prima.gruppo : null, a: c.gruppo } } });
      return { gruppo: c.gruppo };
    });
    return risp(200, { ok: true, ...esito });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    if (e.code === "42P01") return male(503, "Serve l’aggiornamento del database (tabella cassa_voce_gruppo)");
    console.error("vendite_gruppo POST:", e.message);
    return male(502, "Salvataggio non riuscito");
  }
};
module.exports.NON_ABBINATE = NON_ABBINATE;
