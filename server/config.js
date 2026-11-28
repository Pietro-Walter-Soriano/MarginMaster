/* MARGINMASTER · server — configurazione. UNICO punto che legge l'ambiente del processo server.
 *
 * Tutto arriva da variabili d'ambiente (systemd `EnvironmentFile=/etc/marginmaster/env`): niente file di
 * configurazione nel repo, niente valori di default che producano un servizio "quasi giusto". Le variabili
 * del gestionale vero e proprio (DATABASE_URL, MEDUZA_*, ZMENU_*) le leggono `api/` come su Vercel: qui si
 * controlla solo che ci siano, cosi' un deploy sbagliato fallisce all'avvio e non alla prima richiesta.
 */
"use strict";

const OBBLIGATORIE = ["DATABASE_URL", "MEDUZA_USER", "MEDUZA_PASS_HASH", "MEDUZA_COOKIE_SECRET"];

function leggiRelease() {
  try { return require("fs").readFileSync(require("path").join(__dirname, "..", "RELEASE"), "utf8").trim().slice(0, 40) || ""; } catch (e) { return ""; }
}

function leggi(env = process.env) {
  const mancano = OBBLIGATORIE.filter(k => !env[k]);
  const porta = Number(env.PORT || 3000);
  const problemi = [];
  if (mancano.length) problemi.push("variabili mancanti: " + mancano.join(", "));
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) problemi.push("PORT non valida: " + env.PORT);
  if (String(env.MEDUZA_COOKIE_SECRET || "").length < 32) problemi.push("MEDUZA_COOKIE_SECRET sotto i 32 caratteri");
  return {
    problemi,
    /* ascolta SOLO sul loopback: l'unica porta pubblica e' quella di Caddy (443). Aprire il Node alla rete
       salterebbe HTTPS, le intestazioni di sicurezza e il rate-limit del proxy. */
    host: env.HOST || "127.0.0.1",
    porta,
    /* piu' del tetto di Postgres (100) con piu' processi sarebbe controproducente; 10 reggono decine di utenti */
    poolMax: Number(env.PG_POOL_MAX) || 10,
    /* corpi piu' grandi di cosi' si rifiutano prima di leggerli (Vercel: 4,5 MB) */
    corpoMaxMb: Number(env.MAX_BODY_MB) || 8,
    /* la release in corso: MM_RELEASE se c'e', altrimenti il file RELEASE che deploy/rilascia.sh scrive nella cartella della release
       (lo sha del commit) prima di riavviare; senza nessuno dei due "dev". Si vede in /healthz. */
    versione: env.MM_RELEASE || leggiRelease() || "dev",
  };
}

module.exports = { leggi, OBBLIGATORIE };
