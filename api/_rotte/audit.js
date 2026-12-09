/* MEDUZA · /api/audit — il registro delle modifiche (D-074).
 *
 *   GET /api/audit                        ultime 100 scritture del tenant
 *   GET /api/audit?entita=preparazione    filtrate per tipo di cosa
 *   GET /api/audit?chi=mario.rossi        filtrate per persona
 *   GET /api/audit?entita=X&chiave=Y      storia di UNA cosa (la scheda 42, un prezzo)
 *
 * LE RIGHE NON SI TOCCANO, E NON PER CASO: non esiste PUT o DELETE. Un registro da cui si
 * possono togliere righe non e' un registro, e' un promemoria. Le righe le scrive solo
 * `_lib/audit.js`, dentro la transazione del dato.
 *
 *   POST /api/audit { azione: "ripristina", tx }   (D-202) riporta i dati com'erano prima di quella modifica.
 * Non cancella e non corregge la riga del registro: ne aggiunge una nuova ("Ripristinata la modifica di …"). Si puo' solo se
 * la modifica ha meno di 15 giorni e se niente l'ha cambiata ancora; vedi `_lib/ripristino.js`.
 *
 * CHI PUO' LEGGERLO. Serve il permesso `accessi`, cioe' il livello 1 (e l'account di
 * emergenza). Non e' pudore organizzativo: l'audit contiene i prezzi di riferimento e i
 * nomi dei fornitori nei campi `da`/`a`, quindi darlo a chi non ha i dati contabili
 * aggirerebbe il permesso `contabili` passando dalla finestra. Se un giorno serve al
 * livello 2, la strada e' filtrare le entita' per permesso, non allargare questa.
 */
"use strict";
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");
const RIP = require("../_lib/ripristino.js");

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "", troppo = false;
    req.on("data", c => { d += c; if (d.length > 4096) { troppo = true; req.destroy(); } });
    req.on("end", () => troppo ? ko(new Error("body troppo grande")) : ok(d));
    req.on("error", ko);
  });
}

module.exports = async function audit(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => {
    res.statusCode = codice;
    return res.end(JSON.stringify({ errore: msg }));
  };

  if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "POST") {
    res.setHeader("Allow", "GET, HEAD, POST");
    return male(405, "metodo non consentito");
  }

  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "accessi");
  if (!acc.sess) return male(acc.codice, acc.errore);

  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  /* Account (utente, permesso) sul tenant degli account; il resto sul locale attivo (D-165). */
  const ACCOUNT = new Set(["utente", "permesso", "permesso_utente", "accesso_locale"]);
  const tenantDi = e => ACCOUNT.has(e) ? A.tenant() : acc.sess.locale;

  if (req.method === "POST") {
    if (!String(req.headers["content-type"] || "").toLowerCase().startsWith("application/json")) return male(415, "serve Content-Type: application/json");
    let d;
    try { d = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido"); }
    if (!d || d.azione !== "ripristina" || !/^[0-9]{1,18}$/.test(String(d.tx))) return male(400, "azione: ripristina, con tx numerico");
    let esito;
    try {
      esito = await DB.transazione(p, cli => RIP.ripristina(cli, { tx: String(d.tx), tenanti: [...new Set([acc.sess.locale, A.tenant()])], sess: acc.sess }));
    } catch (e) {
      if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
      console.error("audit POST ripristina:", e && e.message);
      return male(502, "ripristino non riuscito: non è stato cambiato niente");
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true, righe: esito.righe, etichetta: esito.etichetta }));
  }

  const u = new URL(req.url, "http://x");
  const entita = u.searchParams.get("entita") || null;
  const chiave = u.searchParams.get("chiave") || null;
  const chi = u.searchParams.get("chi") || null;
  const limite = u.searchParams.get("limite");
  /* Lista chiusa: `entita` finisce in una WHERE parametrizzata, ma un valore libero qui
     vorrebbe dire anche una vista che mostra categorie inventate da chi scrive l'URL. */
  const ENTITA = new Set(["preparazione", "prezzi_base", "utente", "permesso", "abbattimento",
    "preventivo", "fornitore_preventivo", "distinta", "foodcost_benchmark", "accesso_locale", "ripristino", "zmenu_scelta", "foodcost_gruppo", "cassa_voce_gruppo"]);
  if (entita && !ENTITA.has(entita)) return male(400, "entita sconosciuta");
  if (chiave && !entita) return male(400, "con 'chiave' serve anche 'entita'");

  let righe;
  try {
    await AUD.pulisciIstantanee(p);          // D-202: le copie per il ripristino durano 15 giorni
    righe = chiave
      ? await AUD.storico(p, tenantDi(entita), entita, chiave, limite || 50)
      : await AUD.ultime(p, entita ? tenantDi(entita) : [...new Set([acc.sess.locale, A.tenant()])], { limite, entita, chi });
  } catch (e) {
    console.error("audit GET:", e && e.message);
    return male(502, "database non raggiungibile");
  }

  res.statusCode = 200;
  if (req.method === "HEAD") return res.end();
  return res.end(JSON.stringify({ righe }));
};
