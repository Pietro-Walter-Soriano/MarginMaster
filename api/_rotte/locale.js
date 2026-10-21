/* MEDUZA · /api/locale — il locale attivo (Tuka / Meduza), D-165.
 *
 *   GET  → { attivo, locali: [{id, nome}] }      i locali in cui questo utente puo' entrare
 *   POST { locale } → cambia il locale attivo    riemette il cookie con `t` = locale scelto
 *
 * Il server NON si fida del client: `locale` deve stare fra quelli che `accesso()` ha appena riletto dal
 * database per questo utente. Un locale tolto in Accessi sparisce dalla lista dal clic dopo e un POST
 * verso di lui e' 403. Il bot (header x-mdz-bot) sceglie il locale con `x-mdz-locale` e non usa questa rotta.
 */
"use strict";
const A = require("../_lib/auth.js");

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "";
    req.on("data", c => { d += c; if (d.length > 2048) { req.destroy(); ko(new Error("troppo grande")); } });
    req.on("end", () => ok(d));
    req.on("error", ko);
  });
}

module.exports = async function locale(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return male(405, "metodo non consentito");
  }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, null);
  if (!acc.sess) return male(acc.codice, acc.errore);
  const s = acc.sess;

  if (req.method === "GET") {
    res.statusCode = 200;
    return res.end(JSON.stringify({ attivo: s.locale, locali: s.locali }));
  }

  if (s.fonte === "chat") return male(400, "il bot sceglie il locale con l'intestazione x-mdz-locale");
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || "")))
    return male(415, "serve Content-Type: application/json");
  let d;
  try { d = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido"); }
  const scelto = d && typeof d.locale === "string" ? d.locale : "";
  if (!s.locali.some(l => l.id === scelto)) return male(403, "non autorizzato: locale non consentito");

  const https = (req.headers["x-forwarded-proto"] || "http") === "https";
  const cookie = s.fonte === "env"
    ? A.creaCookie(cfg.utente, cfg.secret, { s: "env", v: A.impronta(cfg.hash), t: scelto })
    : A.creaCookie(s.utente, cfg.secret, { s: "db", v: s.sessione, t: scelto });
  A.setCookie(res, cookie, https);
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, attivo: scelto, locali: s.locali }));
};
