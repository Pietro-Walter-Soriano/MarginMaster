/* MARGINMASTER · server di produzione (VPS) — adattatore HTTP sopra gli handler di `api/`.
 *
 *   Caddy (443, HTTPS, compressione, intestazioni)  →  questo processo (127.0.0.1:3000)  →  Postgres (127.0.0.1:5432)
 *
 * Questo file NON contiene logica di prodotto. `api/gate.js` (login, pagine, smistamento di /api/*) e gli
 * handler in `api/_rotte/` sono gli stessi che girano su Vercel: stessa firma `(req, res)`, stessi file, nessuna
 * copia. Qui c'e' solo cio' che un server vero deve fare e una funzione serverless no:
 *   - sondaggi di salute (/healthz, /readyz) fuori dal gate
 *   - log strutturato di ogni richiesta
 *   - tetto alla dimensione del corpo, timeout, keep-alive coerente col proxy
 *   - chiusura ordinata (SIGTERM): finisce le richieste in corso, poi chiude il pool
 *   - errori non gestiti: una richiesta che esplode non butta giu' il processo
 *
 * Cartelle del progetto (separazione dei livelli):
 *   src/      front-end (viste, CSS, boot) — diventa private/app.js e private/cruscotto.html (scripts/web_guscio.js)
 *   api/      API HTTP: gate.js + _rotte/*  (contratto con il front-end)   ·  api/_lib/ = dominio, permessi, accesso ai dati
 *   server/   questo livello: processo, rete, ciclo di vita
 *   scripts/  lavori batch (sync, notturno, check, schema)
 *   deploy/   come il server viene installato (systemd, Caddy, script di rilascio)
 */
"use strict";
const http = require("http");
const C = require("./config.js");
const log = require("./log.js");
const live = require("./live.js");

function creaServer(gate, DB, cfg) {
  const tetto = cfg.corpoMaxMb * 1024 * 1024;
  let inChiusura = false;

  async function pronto() {
    const p = DB.pool();
    if (!p) return { ok: false, motivo: "database non configurato" };
    try {
      await Promise.race([p.query("SELECT 1"), new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 2000))]);
      return { ok: true };
    } catch (e) { return { ok: false, motivo: "database non raggiungibile" }; }
  }

  const server = http.createServer(async (req, res) => {
    const t0 = process.hrtime.bigint();
    const percorso = String(req.url || "/").split("?")[0];
    res.on("finish", () => {
      if (percorso === "/healthz" || percorso === "/readyz") return;   // i sondaggi non riempiono il log
      log.info("req", { metodo: req.method, percorso, stato: res.statusCode,
        ms: Number((process.hrtime.bigint() - t0) / 1000000n), ip: String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || undefined });
    });

    try {
      if (percorso === "/healthz") {                                   // vivo? (nessun accesso al database)
        res.writeHead(inChiusura ? 503 : 200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        return res.end(JSON.stringify({ ok: !inChiusura, versione: cfg.versione, live: live.stato() }));
      }
      if (percorso === "/readyz") {                                    // pronto a servire? (il database risponde)
        const r = await pronto();
        res.writeHead(r.ok && !inChiusura ? 200 : 503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        return res.end(JSON.stringify(r));
      }
      const dichiarato = Number(req.headers["content-length"] || 0);
      if (dichiarato > tetto) {
        res.writeHead(413, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ errore: "richiesta troppo grande" }));
      }
      if (inChiusura) { res.writeHead(503, { "Retry-After": "5", Connection: "close" }); return res.end(); }
      /* dati in diretta (D-281): solo qui, dove il processo vive; su Vercel /api/live non esiste e il browser usa /api/sync */
      if (percorso === "/api/live") return await live.gestisci(req, res);
      await gate(req, res);
    } catch (e) {
      log.error("errore non gestito", { percorso, errore: e && e.message });
      if (!res.headersSent) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ errore: "errore interno" })); }
      else res.end();
    }
  });

  /* Caddy tiene aperte le connessioni verso di noi: il nostro keep-alive deve durare PIU' del suo (120 s di default
     lato Caddy non e' un problema, ma meno di 5 s di Node lo e'): altrimenti il proxy riusa una connessione che noi
     abbiamo gia' chiuso e l'utente vede un 502 a caso. */
  server.keepAliveTimeout = 125000;
  server.headersTimeout = 130000;
  server.requestTimeout = 60000;           // una richiesta (corpo compreso) che non finisce in 60 s e' un client morto
  server.setInterrupt = () => { inChiusura = true; };
  return server;
}

function avvia() {
  const cfg = C.leggi();
  if (cfg.problemi.length) {
    log.error("configurazione non valida: il server non parte", { problemi: cfg.problemi });
    process.exit(78);                                                // EX_CONFIG
  }
  process.env.PG_POOL_MAX = String(cfg.poolMax);                     // letto da api/_lib/db.js
  const gate = require("../api/gate.js");
  const DB = require("../api/_lib/db.js");
  const server = creaServer(gate, DB, cfg);

  server.listen(cfg.porta, cfg.host, () => log.info("in ascolto", { host: cfg.host, porta: cfg.porta, versione: cfg.versione, pool: cfg.poolMax }));

  let chiuso = false;
  const spegni = segnale => {
    if (chiuso) return; chiuso = true;
    log.info("chiusura ordinata", { segnale });
    server.setInterrupt();
    live.chiudi();                                                   // i flussi aperti terrebbero su server.close() per sempre
    server.close(async () => {
      try { const p = DB.pool(); if (p) await p.end(); } catch (e) { /* gia' chiuso */ }
      log.info("chiuso"); process.exit(0);
    });
    setTimeout(() => { log.warn("chiusura forzata dopo 20 s"); process.exit(1); }, 20000).unref();
  };
  process.on("SIGTERM", () => spegni("SIGTERM"));
  process.on("SIGINT", () => spegni("SIGINT"));
  /* una promessa rifiutata dentro un handler non deve fermare il servizio per tutti gli altri utenti */
  process.on("unhandledRejection", e => log.error("promessa rifiutata", { errore: e && e.message }));
  process.on("uncaughtException", e => { log.error("eccezione non gestita", { errore: e && e.message }); spegni("uncaughtException"); });
}

module.exports = { creaServer };
if (require.main === module) avvia();
