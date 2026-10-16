/* MEDUZA · /api/io — chi sono e cosa posso fare, per chi chiama le API senza la pagina (D-147).
 *
 *   GET → { utente, nome, livello, fonte, permessi: { id: bool } }
 *
 * La pagina riceve gli stessi dati dentro l'HTML (gate.js, `perApp`); il bot Telegram non ha
 * una pagina, e le maschere che il browser applica (i totali per categoria, D-129) le deve
 * applicare il comando del Pi: per farlo deve sapere i permessi EFFETTIVI di chi scrive, riletti
 * a ogni richiesta come per tutte le altre rotte. Sola lettura, nessun dato del locale.
 */
"use strict";
const A = require("../_lib/auth.js");

module.exports = async function io(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return male(405, "metodo non consentito");
  }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, null);
  if (!acc.sess) return male(acc.codice, acc.errore);
  const s = acc.sess;
  res.statusCode = 200;
  if (req.method === "HEAD") return res.end();
  return res.end(JSON.stringify({ utente: s.utente, nome: s.nome, livello: s.livello, fonte: s.fonte,
    permessi: s.permessi || {} }));
};
