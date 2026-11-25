/* MARGINMASTER · server — aggiornamenti IN DIRETTA fra computer (D-281).
 *
 * Walter, 25/11: «rendi il sito con i dati LIVE, non con aggiornamento ogni 5 secondi […] come fanno i veri server che hanno i dati live
 * anche se sono modificati da un altro utente».
 *
 * COME. Niente giro: e' il DATABASE che avvisa.
 *   1. Ogni scrittura condivisa scrive la sua riga di registro (`audit`) nella stessa transazione del dato (D-074). Un trigger su `audit`
 *      (e su `payload_cache`, le fatture rigenerate dal notturno) fa `pg_notify('mdz_live', <locale>)`. Il NOTIFY parte SOLO al COMMIT:
 *      una transazione annullata non avvisa nessuno, e cento righe di registro nella stessa transazione fanno UN avviso (Postgres scarta
 *      i doppioni con lo stesso testo).
 *   2. Questo processo tiene UNA connessione in `LISTEN mdz_live` (non una per utente) e i browser restano collegati a GET /api/live con
 *      Server-Sent Events: una risposta HTTP che non finisce, su cui il server scrive una riga quando c'e' qualcosa di nuovo.
 *   3. All'avviso, per ogni locale toccato si fa UNA lettura (la stessa di /api/sync: `v` = ultima riga del registro, `d` = fatture) e la si
 *      manda a tutti i browser di quel locale. Mille browser collegati costano una query per modifica, non mille.
 * Latenza: il tempo del COMMIT piu' qualche millisecondo. Traffico a riposo: un battito di pochi byte ogni 25 s per tenere aperti proxy e
 * Cloudflare (che chiude una connessione muta dopo ~100 s).
 *
 * SSE e non WebSocket: il flusso serve in una sola direzione (server → browser; le scritture restano le API di sempre), passa da Caddy e da
 * Cloudflare senza configurazione, si riconnette da solo (`retry`) e porta il cookie di sessione come qualunque richiesta.
 *
 * SE QUALCOSA SI ROMPE non si perde niente, si rallenta:
 *   - la connessione LISTEN cade (riavvio di Postgres): si riconnette con attesa crescente; appena e' su, si rilegge lo stato di ogni locale
 *     collegato (gli avvisi persi nel buco si recuperano cosi'); finche' e' giu', lo stato si rilegge ogni 5 s per locale (non per browser);
 *   - in ogni caso, una rilettura di sicurezza ogni 60 s: se un avviso si perdesse, il ritardo massimo e' un minuto, non per sempre;
 *   - il browser perde la connessione: `EventSource` riprova da solo; al rientro riceve subito lo stato attuale e confronta;
 *   - su Vercel /api/live non esiste (una funzione serverless non tiene connessioni aperte): il browser torna al giro di /api/sync.
 *
 * SICUREZZA. Il collegamento passa da `accesso()` come ogni API; la sessione si riverifica ogni 5 minuti e subito dopo ogni modifica agli
 * account (utente disattivato, password cambiata, locale tolto): chi non e' piu' autorizzato riceve `fine` e la connessione si chiude.
 * Il flusso porta solo cio' che porta /api/sync: un numero, chi ha fatto l'ultima modifica e di cosa. Nessun dato contabile.
 */
"use strict";
const { Client } = require("pg");
const A = require("../api/_lib/auth.js");
const DB = require("../api/_lib/db.js");
const SYNC = require("../api/_rotte/sync.js");
const log = require("./log.js");

const CANALE = "mdz_live";
const TIC_MS = 5000;               // orologio interno
const BATTITO_TIC = 5;             // 25 s: un commento SSE per tenere aperti proxy e Cloudflare
const SICUREZZA_TIC = 12;          // 60 s: rilettura di sicurezza anche con l'ascolto attivo
const RIVERIFICA_TIC = 60;         // 5 min: le sessioni collegate si riverificano
const RACCOLTA_MS = 30;            // avvisi ravvicinati (piu' transazioni in fila) diventano una lettura sola
const MAX_CONN = 2000;
const MAX_CODA = 256 * 1024;       // un browser che non legge piu' (rete appesa) non accumula memoria: si stacca

const conn = new Set();                         // { req, res, locale, utente }
const perLocale = new Map();                    // locale -> Set di conn
const ultimoStato = new Map();                  // locale -> testo dell'ultimo evento inviato
const daRileggere = new Set();
let rivedereSessioni = false, timerRaccolta = null, svuotando = false;
let ascolto = null, ascoltoOk = false, tentativi = 0, orologio = null, tic = 0, chiuso = false;

const evento = (nome, dati) => `event: ${nome}\ndata: ${dati}\n\n`;

function scrivi(c, testo) {
  if (c.res.writableEnded || c.res.destroyed) return stacca(c);
  if (c.res.writableLength > MAX_CODA) { c.res.destroy(); return stacca(c); }
  try { c.res.write(testo); } catch (e) { stacca(c); }
}

function stacca(c) {
  if (!conn.delete(c)) return;
  const s = perLocale.get(c.locale);
  if (s) { s.delete(c); if (!s.size) { perLocale.delete(c.locale); ultimoStato.delete(c.locale); } }
  if (!c.res.writableEnded) try { c.res.end(); } catch (e) { /* gia' chiusa */ }
}

/* ------------------------------------------------------------------ l'ascolto del database */
function connettiAscolto() {
  if (chiuso || ascolto) return;
  const u = DB.url();
  if (!u) return;
  const c = new Client({ connectionString: u, application_name: "meduza-live", keepAlive: true,
    ssl: /localhost|127\.0\.0\.1/.test(u) ? false : { rejectUnauthorized: true } });
  ascolto = c;
  const giu = e => {
    if (ascolto !== c) return;
    ascolto = null; ascoltoOk = false;
    c.removeAllListeners(); c.on("error", () => {});
    c.end().catch(() => {});
    if (chiuso) return;
    const attesa = Math.min(30000, 500 * 2 ** Math.min(tentativi++, 6));
    log.warn("live: ascolto del database caduto, riprovo", { errore: e && e.message, ms: attesa });
    setTimeout(connettiAscolto, attesa).unref();
  };
  c.on("error", giu);
  c.on("end", () => giu(new Error("connessione chiusa")));
  c.on("notification", n => { if (n.channel === CANALE) segna(String(n.payload || "").split(":")[0]); });
  c.connect().then(() => c.query("LISTEN " + CANALE)).then(() => {
    if (ascolto !== c) return;
    ascoltoOk = true; tentativi = 0;
    log.info("live: in ascolto", { collegati: conn.size });
    tutti();                                   // cio' che e' successo mentre l'ascolto era giu'
  }).catch(giu);
}

/* un avviso: `locale` e' il tenant della riga. Il tenant degli ACCOUNT vale per tutti i locali (/api/sync lo legge per ognuno). */
function segna(locale) {
  if (locale === A.tenant()) { rivedereSessioni = true; tutti(); return; }
  if (perLocale.has(locale)) { daRileggere.add(locale); pianifica(); }
}
function tutti() { for (const l of perLocale.keys()) daRileggere.add(l); pianifica(); }
function pianifica() {
  if (timerRaccolta || svuotando) return;
  timerRaccolta = setTimeout(svuota, RACCOLTA_MS);
}

async function svuota() {
  timerRaccolta = null;
  svuotando = true;
  try {
    if (rivedereSessioni) { rivedereSessioni = false; await riverifica(); }
    const p = DB.pool();
    const locali = [...daRileggere]; daRileggere.clear();
    if (!p) return;
    await Promise.all(locali.map(async l => {
      if (!perLocale.has(l)) return;
      let st;
      try { st = JSON.stringify(await SYNC.leggi(p, l)); }
      catch (e) { log.warn("live: lettura dello stato fallita", { locale: l, errore: e && e.message }); return; }
      if (ultimoStato.get(l) === st) return;      // gia' mandato: niente rumore
      ultimoStato.set(l, st);
      const testo = evento("v", st);
      for (const c of perLocale.get(l) || []) scrivi(c, testo);
    }));
  } finally {
    svuotando = false;
    if (daRileggere.size || rivedereSessioni) pianifica();
  }
}

/* chi e' collegato e' ancora autorizzato, e nello stesso locale? */
async function riverifica() {
  const cfg = A.config(process.env);
  for (const c of [...conn]) {
    let ok = false;
    try { const a = await A.accesso(c.req, cfg, null); ok = !!(a.sess && a.sess.locale === c.locale); }
    catch (e) { ok = true; }                      // database giu': non si stacca nessuno per un guasto nostro
    if (!ok) { scrivi(c, evento("fine", "{}")); stacca(c); }
  }
}

function avviaOrologio() {
  if (orologio) return;
  orologio = setInterval(() => {
    tic++;
    if (!conn.size) return;
    if (tic % BATTITO_TIC === 0) for (const c of [...conn]) scrivi(c, ": .\n\n");
    if (tic % RIVERIFICA_TIC === 0) rivedereSessioni = true;
    if (!ascoltoOk || tic % SICUREZZA_TIC === 0 || rivedereSessioni) tutti();
    if (!ascolto) connettiAscolto();
  }, TIC_MS);
  orologio.unref();
}

/* ------------------------------------------------------------------ GET /api/live */
async function gestisci(req, res) {
  A.headerBase(res);
  const json = (codice, errore) => {
    res.statusCode = codice;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    return res.end(JSON.stringify({ errore }));
  };
  if (req.method !== "GET") { res.setHeader("Allow", "GET"); return json(405, "metodo non consentito"); }
  if (chiuso) { res.setHeader("Retry-After", "5"); return json(503, "in chiusura"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return json(503, cfg.errore);
  const acc = await A.accesso(req, cfg, null);
  if (!acc.sess) return json(acc.codice, acc.errore);
  if (conn.size >= MAX_CONN) { res.setHeader("Retry-After", "30"); return json(503, "troppi collegamenti"); }
  const p = DB.pool();
  if (!p) return json(503, "database non configurato");

  /* no-transform: nessun proxy (Cloudflare compreso) deve comprimere o trattenere il flusso */
  res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, no-transform",
    "X-Accel-Buffering": "no" });
  if (req.socket) { req.socket.setNoDelay(true); req.socket.setKeepAlive(true, 30000); }
  const c = { req, res, locale: acc.sess.locale, utente: acc.sess.utente || null };
  conn.add(c);
  if (!perLocale.has(c.locale)) perLocale.set(c.locale, new Set());
  perLocale.get(c.locale).add(c);
  req.on("close", () => stacca(c));
  res.on("error", () => stacca(c));

  res.write("retry: 3000\n\n");
  connettiAscolto();
  avviaOrologio();
  /* lo stato attuale, subito: il browser parte (o riparte, dopo un buco) da qui e confronta */
  let st = ultimoStato.get(c.locale);
  if (!st) {
    try { st = JSON.stringify(await SYNC.leggi(p, c.locale)); ultimoStato.set(c.locale, st); }
    catch (e) { st = null; }
  }
  if (st && conn.has(c)) scrivi(c, evento("v", st));
}

/* chiusura ordinata: senza questo `server.close()` aspetterebbe per sempre le connessioni aperte */
function chiudi() {
  chiuso = true;
  if (orologio) clearInterval(orologio);
  for (const c of [...conn]) stacca(c);
  if (ascolto) { const a = ascolto; ascolto = null; a.removeAllListeners(); a.on("error", () => {}); a.end().catch(() => {}); }
}

const stato = () => ({ collegati: conn.size, locali: perLocale.size, ascolto: ascoltoOk });

module.exports = { gestisci, chiudi, stato, CANALE };
