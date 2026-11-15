/* MEDUZA · demo online — autenticazione minima ma VERA.
 *
 * Principio: il cruscotto non deve mai esistere come file statico pubblico.
 * Se l'HTML sta in /public, Vercel lo serve prima di qualunque controllo e la
 * password diventa decorazione: i dati sono dentro il file. Percio' l'HTML
 * vive fuori dalla web root e lo restituisce SOLO una funzione che ha gia'
 * verificato il cookie.
 *
 * La password non e' nel codice: sta in variabile d'ambiente, e ci sta come
 * hash scrypt con salt. Un hash in env non protegge da chi legge le env (che
 * puo' comunque cambiarlo), protegge da chi legge un log, uno screenshot del
 * pannello Vercel o un backup: la password del cliente non compare in chiaro
 * da nessuna parte.
 *
 * Dal D-072 gli account sono due specie. Gli utenti del pannello Accessi stanno nella
 * tabella `utente`, con livello e permessi riletti dal database A OGNI richiesta: revoca
 * e cambio permessi valgono dal clic dopo. L'account in env resta come emergenza: LV1
 * fisso, non tocca il database, e il suo cookie muore appena si ruota l'hash.
 */
const crypto = require("crypto");
const DB = require("./db.js");
const U = require("./utenti.js");
const P = require("./permessi.js");

const COOKIE = "mdz";
const DURATA_MS = 12 * 60 * 60 * 1000;   // 12 ore: una giornata di demo, non un mese

/* --------------------------------------------------------------- password */

/** scrypt con salt esplicito. Formato: scrypt$<salt-hex>$<hash-hex>. */
function hashPassword(pass, saltHex) {
  const salt = saltHex ? Buffer.from(saltHex, "hex") : crypto.randomBytes(16);
  const h = crypto.scryptSync(String(pass), salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("hex")}$${h.toString("hex")}`;
}

/** Confronto a tempo costante: `===` su una stringa segreta perde byte a byte. */
function eqSicuro(a, b) {
  const A = Buffer.from(String(a)), B = Buffer.from(String(b));
  if (A.length !== B.length) {
    crypto.timingSafeEqual(A, A);        // consuma lo stesso tempo, non rivela la lunghezza
    return false;
  }
  return crypto.timingSafeEqual(A, B);
}

function verificaPassword(pass, stored) {
  if (!stored) return false;
  const p = String(stored).split("$");
  if (p.length !== 3 || p[0] !== "scrypt") return false;
  return eqSicuro(hashPassword(pass, p[1]), stored);
}

/* Password RILEGGIBILI (D-073). L'account di emergenza deve poter rivedere dal pannello
 * la password di ogni utente, per comunicarla senza passare dal Pi. Accanto all'hash (che
 * resta l'unica cosa che il login guarda) si salva una copia AES-256-GCM. La chiave non
 * sta nel database: si ricava con HKDF da MEDUZA_COOKIE_SECRET, con un'etichetta propria
 * (la stessa stringa non firma cookie e cifra password con la stessa chiave). Chi copia
 * Neon ha hash e cifrati, non le password; chi legge le env di Vercel aveva gia' tutto.
 * Ruotare il segreto rende illeggibili le copie: leggiPassword da' null, il pannello lo
 * dice, e la password si reimposta. Formato: gcm1$<iv>$<tag>$<cifrato>, base64url. */
function chiavePassword(secret) {
  return Buffer.from(crypto.hkdfSync("sha256", String(secret), "meduza", "password-rileggibili-v1", 32));
}

function cifraPassword(pass, secret) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", chiavePassword(secret), iv);
  const x = Buffer.concat([c.update(String(pass), "utf8"), c.final()]);
  return `gcm1$${b64u(iv)}$${b64u(c.getAuthTag())}$${b64u(x)}`;
}

/** La password in chiaro, o null: copia assente, segreto ruotato, testo alterato. */
function leggiPassword(stored, secret) {
  const p = String(stored || "").split("$");
  if (p.length !== 4 || p[0] !== "gcm1" || !secret) return null;
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", chiavePassword(secret), Buffer.from(p[1], "base64url"));
    d.setAuthTag(Buffer.from(p[2], "base64url"));
    return Buffer.concat([d.update(Buffer.from(p[3], "base64url")), d.final()]).toString("utf8");
  } catch { return null; }
}

/* ----------------------------------------------------------------- cookie */

const b64u = b => Buffer.from(b).toString("base64url");

function firma(payload, secret) {
  return crypto.createHmac("sha256", secret).update(payload).digest("base64url");
}

/* Il cookie porta {u, s, v, exp} (D-072):
 *   s = "env" — l'account di emergenza dell'ambiente Vercel; v = impronta del suo hash,
 *               cosi' ruotare MEDUZA_PASS_HASH chiude SUBITO le sue sessioni aperte, non
 *               dopo 12 ore (e' il passo che al cambio di regime toglie il LV1 a chi
 *               conosceva la password condivisa);
 *   s = "db"  — un utente della tabella `utente`; v = la sua versione di sessione.
 * Un cookie senza `s` e' del formato di prima: non vale piu', si rientra dal login. */
function creaCookie(utente, secret, sess) {
  const s = sess || {};
  const payload = b64u(JSON.stringify({
    u: utente, s: s.s || "env", v: s.v == null ? null : s.v, t: s.t || undefined, exp: Date.now() + DURATA_MS }));
  return `${payload}.${firma(payload, secret)}`;
}

/** Il contenuto del cookie se e' integro e non scaduto, altrimenti null. */
function leggiPayload(valore, secret) {
  if (!valore || !secret) return null;
  const i = valore.lastIndexOf(".");
  if (i < 1) return null;
  const payload = valore.slice(0, i), mac = valore.slice(i + 1);
  if (!eqSicuro(mac, firma(payload, secret))) return null;   // firma prima di parsare
  let d;
  try { d = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); }
  catch { return null; }
  if (!d || typeof d.exp !== "number" || Date.now() > d.exp) return null;
  return d;
}

/** Ritorna l'utente se il cookie e' integro e non scaduto, altrimenti null.
 *  Solo la firma: chi deve AUTORIZZARE usa `sessione()`, che guarda anche il database. */
function leggiCookie(valore, secret) {
  const d = leggiPayload(valore, secret);
  return (d && d.u) || null;
}

/** Impronta corta dell'hash dell'account di emergenza. Non serve a proteggere l'hash
 *  (sta gia' nell'ambiente, non nel cookie in chiaro: il cookie e' firmato, non cifrato,
 *  e 16 caratteri di sha256 non aiutano a indovinare una password scrypt). */
function impronta(hash) {
  return crypto.createHash("sha256").update(String(hash)).digest("base64url").slice(0, 16);
}

/** Cookie dell'account di emergenza per la config corrente. */
function cookieEnv(cfg) {
  return creaCookie(cfg.utente, cfg.secret, { s: "env", v: impronta(cfg.hash) });
}

function parseCookies(header) {
  const out = {};
  for (const p of String(header || "").split(";")) {
    const i = p.indexOf("=");
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  }
  return out;
}

/* ------------------------------------------------------------ ambiente */

/** Config letta dall'ambiente. `errore` != null = la demo NON deve partire.
 *  Nessun default, nessuna password di comodo: un fallback "admin/admin"
 *  dimenticato in produzione e' esattamente il modo in cui queste cose finiscono male. */
function config(env) {
  const utente = env.MEDUZA_USER;
  const hash = env.MEDUZA_PASS_HASH;
  const secret = env.MEDUZA_COOKIE_SECRET;
  if (!utente || !hash || !secret)
    return { errore: "configurazione incompleta: servono MEDUZA_USER, MEDUZA_PASS_HASH, MEDUZA_COOKIE_SECRET" };
  if (String(secret).length < 32)
    return { errore: "MEDUZA_COOKIE_SECRET troppo corto: minimo 32 caratteri" };
  if (!String(hash).startsWith("scrypt$"))
    return { errore: "MEDUZA_PASS_HASH non e' un hash scrypt (usa: node scripts/web_hash.js)" };
  return { utente, hash, secret, errore: null };
}

/* ------------------------------------------------------------ sessione (D-072) */

/** Tenant degli ACCOUNT (utenti, password, livelli, permessi, accesso per locale): quello del deploy,
 *  MAI il `?tenant=` della richiesta. Chi puo' scegliere il tenant nella query sceglierebbe anche in
 *  quale tabella utenti cercarsi. I DATI di un locale (fatture, prezzi, schede) NON usano questo: usano
 *  `sess.locale`, il locale attivo della sessione (D-165), scelto fra quelli consentiti all'utente. */
const tenant = () => process.env.MEDUZA_TENANT || "tuka";

/** Username degli utenti del database: minuscolo, 3-32 caratteri, niente spazi. */
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;

/** Locali dell'utente e locale attivo (D-165). `richiesto` = quello nel cookie (o nell'header del bot): vale solo
 *  se l'utente e' ancora abilitato; altrimenti il tenant del deploy, se consentito; altrimenti il primo consentito;
 *  se non gliene resta nessuno `attivo` e' null e `accesso()` risponde 403. */
/* Senza una scelta nel cookie (accesso appena fatto) si parte dal locale Meduza (Walter, 15/11), se l'utente ci puo' entrare. */
const LOCALE_DI_PARTENZA = "meduza";
function scegliLocale(consentiti, richiesto) {
  const ids = consentiti.map(l => l.id);
  const attivo = ids.includes(richiesto) ? richiesto : ids.includes(LOCALE_DI_PARTENZA) ? LOCALE_DI_PARTENZA : ids.includes(tenant()) ? tenant() : (ids[0] || null);
  return { locale: attivo, locali: consentiti };
}

/** Chi e' e cosa puo' fare chi ha fatto la richiesta: {utente, nome, livello, fonte,
 *  permessi} oppure null. Per gli utenti del database la risposta si rilegge A OGNI
 *  richiesta: disattivare qualcuno o togliergli un permesso vale dal clic dopo, non dalla
 *  scadenza del cookie. Lancia se il database non risponde (chi chiama decide il 502).
 *  L'account di emergenza non tocca il database: e' la porta che resta aperta quando
 *  il database e' giu' o quando la tabella utenti e' stata sbagliata. */
async function sessione(req, cfg) {
  if (cfg.errore) return null;
  const d = leggiPayload(parseCookies(req.headers.cookie)[COOKIE], cfg.secret);
  if (!d || typeof d.u !== "string") return null;
  if (d.s === "env") {
    if (d.u !== cfg.utente || d.v !== impronta(cfg.hash)) return null;
    /* L'emergenza vede tutti i locali che esistono; se il database e' giu' resta il locale del deploy,
       cosi' entra comunque (e' la sua ragione d'essere). */
    let tutti = [{ id: tenant(), nome: tenant() }];
    try { const p0 = DB.pool(); if (p0) { const l = await U.locali(p0); if (l.length) tutti = l.map(x => ({ id: x.id, nome: x.nome })); } }
    catch (e) { /* database giu': locale del deploy */ }
    return { utente: d.u, nome: d.u, livello: 1, fonte: "env", permessi: P.tutti(), nascoste: [], ...scegliLocale(tutti, d.t) };
  }
  if (d.s !== "db") return null;
  const p = DB.pool();
  if (!p) return null;
  const r = await U.perSessione(p, tenant(), d.u);
  if (!r || !r.attivo || r.sessione !== d.v) return null;
  return { utente: r.username, nome: r.nome, livello: r.livello, fonte: "db", sessione: r.sessione,
    permessi: P.effettivi(r.livello, r.permessi, r.personali),
    nascoste: P.nascoste(r.livello, r.permessi, r.personali),
    ...scegliLocale(await U.localiConsentiti(p, tenant(), r.username), d.t) };
}

/** Il cancello delle API: {sess} se la richiesta passa, altrimenti {codice, errore}.
 *  `permesso` null = basta essere autenticati. Un 403 e non un 401: la sessione e' buona,
 *  e' la porta che non e' sua — rimandarlo al login lo farebbe rientrare nello stesso muro. */
/* BOT TELEGRAM (D-147). Il Pi chiama le stesse API con due intestazioni: la chiave condivisa
 * MEDUZA_BOT_KEY (solo nell'ambiente Vercel e in .env.local del Pi) e il codice Telegram di chi
 * ha scritto, che OpenClaw passa al comando e l'agente non puo' scegliere. Il codice si cerca
 * in `utente.telegram_id` (pannello Accessi): stesso livello, stessi permessi, riletti a ogni
 * richiesta. Solo per le API, mai per la pagina: il bot non ha un cruscotto da vedere. */
const tutti = () => P.tutti();
async function tuttiILocali() {
  try { const p0 = DB.pool(); if (p0) { const l = await U.locali(p0); if (l.length) return l.map(x => ({ id: x.id, nome: x.nome })); } }
  catch (e) { /* database giu' */ }
  return [{ id: tenant(), nome: tenant() }];
}
async function sessioneBot(req) {
  const chiave = process.env.MEDUZA_BOT_KEY;
  const k = req.headers["x-mdz-bot"], tg = String(req.headers["x-mdz-telegram"] || "");
  if (!chiave || String(chiave).length < 32 || !k || !eqSicuro(k, chiave) || !/^[0-9]{3,20}$/.test(tg)) return null;
  /* L'account di emergenza non sta nella tabella: il suo codice Telegram sta in env. */
  const tgEnv = String(process.env.MEDUZA_BOT_ENV_TG || "");
  const cfg = config(process.env);
  if (tgEnv && tg === tgEnv && !cfg.errore)
    return { utente: cfg.utente, nome: cfg.utente, livello: 1, fonte: "chat", telegram: tg, permessi: tutti(), nascoste: [],
      ...scegliLocale(await tuttiILocali(), req.headers["x-mdz-locale"]) };
  const p = DB.pool();
  if (!p) return null;
  const r = await U.perTelegram(p, tenant(), tg);
  if (!r || !r.attivo) return null;
  return { utente: r.username, nome: r.nome, livello: r.livello, fonte: "chat", telegram: tg,
    permessi: P.effettivi(r.livello, r.permessi, r.personali),
    nascoste: P.nascoste(r.livello, r.permessi, r.personali),
    ...scegliLocale(await U.localiConsentiti(p, tenant(), r.username), req.headers["x-mdz-locale"]) };
}

async function accesso(req, cfg, permesso) {
  if (cfg.errore) return { codice: 503, errore: cfg.errore };
  let sess;
  try { sess = req.headers["x-mdz-bot"] ? await sessioneBot(req) : await sessione(req, cfg); }
  catch (e) { return { codice: 502, errore: "database non raggiungibile (verifica sessione)" }; }
  if (!sess) return { codice: 401, errore: "non autenticato" };
  if (!sess.locale) return { codice: 403, errore: "non autorizzato: nessun locale abilitato per questo utente" };
  if (permesso && !P.puo(sess, permesso))
    return { codice: 403, errore: "non autorizzato: il tuo livello non ha questo permesso" };
  return { sess };
}

function setCookie(res, valore, sicuro) {
  const parti = [`${COOKIE}=${valore}`, "Path=/", "HttpOnly", "SameSite=Lax",
    `Max-Age=${valore ? Math.floor(DURATA_MS / 1000) : 0}`];
  if (sicuro) parti.push("Secure");
  res.setHeader("Set-Cookie", parti.join("; "));
}

/** Intestazioni comuni: la demo non va indicizzata e non va messa in cache
 *  da nessun proxy. Un cruscotto in cache CDN e' un cruscotto senza password. */
function headerBase(res) {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
}

module.exports = {
  COOKIE, DURATA_MS, hashPassword, verificaPassword, eqSicuro, cifraPassword, leggiPassword,
  creaCookie, leggiPayload, leggiCookie, impronta, cookieEnv, parseCookies, config,
  tenant, scegliLocale, USERNAME, sessione, sessioneBot, accesso, setCookie, headerBase,
};
