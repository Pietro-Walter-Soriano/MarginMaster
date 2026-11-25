/* MEDUZA · /api/sync — «e' cambiato qualcosa?» per la sincronia fra computer (D-224).
 *
 * Walter, 07/11: «2 persone da 2 pc diversi devono vedere sempre i dati aggiornati live anche dell'altro computer: se A modifica il
 * benchmark dei pomodori, anche B deve vederlo, subito, senza aggiornare».
 *
 *   GET /api/sync   →  { v, chi, cosa, d, locale, utente }
 *       v       numero che sale a ogni modifica condivisa (id dell'ultima riga del registro)
 *       chi     chi ha fatto l'ultima modifica;  cosa  di che cosa si tratta (testo breve, per l'avviso «X ha cambiato …»)
 *       d       quando il Pi ha rigenerato i dati delle fatture (cambia con il sync, non con una modifica a mano)
 *
 * COME FUNZIONA. Vercel non tiene connessioni aperte fra due computer: ogni computer chiede, ogni pochi secondi, QUESTA risposta minuscola.
 * `v` e' l'id dell'ultima riga del registro delle modifiche (`audit`) del locale attivo e degli account. Ogni scrittura condivisa
 * (benchmark, zone, unita', classi, nomi, emoji, categorie, escluse, cestino, ordini, liste, consegne, centri, pagamenti, preventivi,
 * food cost, accessi…) scrive la sua riga di registro DENTRO la stessa transazione del dato (D-074): se il dato e' entrato, `v` e' salito.
 * Nessuna tabella nuova e nessuno schema da applicare: il registro c'e' gia'.
 *
 * Il browser confronta `v` con l'ultimo che ha visto; se e' cambiato, rilegge le scelte condivise e il modulo che sta guardando.
 *
 * COSTO. Due ricerche per indice (l'ultima riga di ogni registro) e una sul payload: non crescono con la storia. In piu', l'esito si tiene
 * 2 secondi in memoria dell'istanza: tre computer che chiedono insieme fanno UNA query. Il browser smette di chiedere dopo 2 minuti senza
 * che nessuno tocchi la pagina (e a scheda in background), cosi' Neon puo' spegnersi la notte.
 *
 * PERMESSO. Basta una sessione valida: non porta nessun dato contabile, solo un numero e, di una modifica, chi e cosa.
 */
"use strict";
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");

const TENUTA_MS = 2000;
const memo = new Map();                      // locale -> { quando, esito }
const verso = n => (n == null ? null : String(n).slice(0, 80));

/* UN SOLO VIAGGIO AL DATABASE (D-225): ultima modifica del locale, ultima degli account e momento dei dati delle fatture escono dalla stessa
   istruzione. Ogni viaggio verso Neon costa piu' del lavoro che fa; due erano il doppio di uno. Se la tabella dei payload manca (database
   non ancora aggiornato) si ricade sulla sola lettura del registro, e il segnale delle fatture nuove semplicemente non c'e'. */
const SQL_COMPLETA = `SELECT x.id, x.chi, x.entita, x.etichetta,
       (SELECT max(generato) FROM payload_cache WHERE tenant_id = $1) AS g
  FROM (
    (SELECT id, chi, entita, etichetta FROM audit WHERE tenant_id = $1 ORDER BY id DESC LIMIT 1)
    UNION ALL
    (SELECT id, chi, entita, etichetta FROM audit WHERE tenant_id = $2 ORDER BY id DESC LIMIT 1)
  ) x ORDER BY x.id DESC LIMIT 1`;
const SQL_SOLO_REGISTRO = `SELECT id, chi, entita, etichetta, NULL AS g FROM (
    (SELECT id, chi, entita, etichetta FROM audit WHERE tenant_id = $1 ORDER BY id DESC LIMIT 1)
    UNION ALL
    (SELECT id, chi, entita, etichetta FROM audit WHERE tenant_id = $2 ORDER BY id DESC LIMIT 1)
  ) x ORDER BY id DESC LIMIT 1`;
async function leggi(p, locale) {
  const t = [locale, A.tenant()];
  let r;
  try { r = await p.query(SQL_COMPLETA, t); }
  catch (e) { r = await p.query(SQL_SOLO_REGISTRO, t); }
  const u = r.rows[0] || null;
  let d = null;
  if (u && u.g) d = new Date(u.g).toISOString();
  else if (!u) {
    /* registro vuoto: il segnale delle fatture comunque c'e' (un locale nuovo non ha ancora modifiche) */
    try {
      const g = await p.query("SELECT max(generato) AS g FROM payload_cache WHERE tenant_id = $1", [locale]);
      d = g.rows[0] && g.rows[0].g ? new Date(g.rows[0].g).toISOString() : null;
    } catch (e) { /* nessun segnale: il resto funziona */ }
  }
  return { v: u ? Number(u.id) || 0 : 0, chi: u ? u.chi || null : null, cosa: u ? verso(u.etichetta || u.entita) : null, d };
}

module.exports = async function sync(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, private");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  if (req.method !== "GET" && req.method !== "HEAD") { res.setHeader("Allow", "GET, HEAD"); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, null);
  if (!acc.sess) return male(acc.codice, acc.errore);
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const locale = acc.sess.locale;
  let esito;
  const m = memo.get(locale);
  if (m && Date.now() - m.quando < TENUTA_MS) esito = m.esito;
  else {
    try { esito = await leggi(p, locale); }
    catch (e) { console.error("sync:", e && e.message); return male(502, "database non raggiungibile"); }
    memo.set(locale, { quando: Date.now(), esito });
  }
  res.statusCode = 200;
  if (req.method === "HEAD") return res.end();
  return res.end(JSON.stringify(Object.assign({ locale, utente: acc.sess.utente || null }, esito)));
};
module.exports._azzera = () => memo.clear();
/* la stessa lettura, per il flusso in diretta del server (server/live.js, D-281) */
module.exports.leggi = leggi;
