#!/usr/bin/env node
/* aruba_client.js — ROTTA 1 (D-019 add.5): client JSON su OIDC direct grant.
   Nessun browser. Zero dipendenze. SOLO LETTURA per costruzione:
   - i soli metodi HTTP ammessi verso il pannello sono GET (whitelist hard-coded);
   - il POST esiste unicamente verso il token endpoint di Keycloak;
   - nessun path di invio/accettazione/cancellazione e' presente in questo file.

   Uso:
     ARUBA_USER=... ARUBA_PASS=... node scripts/aruba_client.js login
     ARUBA_USER=... ARUBA_PASS=... node scripts/aruba_client.js discover
     ARUBA_USER=... ARUBA_PASS=... node scripts/aruba_client.js lista --giorni=45
     node scripts/aruba_client.js selftest        # nessuna credenziale: verifica le precondizioni

   Le credenziali si passano SOLO da env (o data/aruba/credenziali.json, chmod 600).
   Non finiscono mai in log, in argv o su disco.                                   */

"use strict";
const https = require("https");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

const IDP = "https://loginfatturazione.aruba.it";
const REALM = "einv-core-it";
const CLIENT_ID = "einvoicing-fe-ita-client";
const PANEL = "https://fatturazioneelettronica.aruba.it";
// UA Chrome desktop obbligatorio: con "HeadlessChrome" il WAF Aruba risponde 500
// "The URL you requested has been blocked" (verificato, D-019 add.4).
const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) " +
  "Chrome/128.0.0.0 Safari/537.36";

const DIR = path.join(__dirname, "..", "data", "aruba");
const DIR_XML = path.join(DIR, "xml");
const TOKEN_CACHE = path.join(DIR, "token.json");
const LOG = path.join(DIR, "client.log");

/* ---------- utilita' ---------- */
function ora() { return new Date().toISOString(); }
function log(msg) {
  const riga = ora() + "  " + msg;
  console.log(riga);
  try { fs.mkdirSync(DIR, { recursive: true }); fs.appendFileSync(LOG, riga + "\n"); } catch (_) {}
}
function segreto(s) { // per i log: mai la password, mai il token intero
  if (!s) return "(vuoto)";
  return s.length <= 8 ? "***" : s.slice(0, 4) + "…" + s.slice(-4) + " (" + s.length + " ch)";
}
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));

function richiesta(metodo, urlStr, { headers = {}, body = null, timeout = 30000 } = {}) {
  return new Promise((risolvi, rifiuta) => {
    const u = new URL(urlStr);
    const opt = {
      method: metodo,
      hostname: u.hostname,
      port: 443,
      path: u.pathname + u.search,
      headers: Object.assign({ "User-Agent": UA, "Accept": "application/json, */*" }, headers),
      timeout,
    };
    const req = https.request(opt, (res) => {
      const pezzi = [];
      res.on("data", (c) => pezzi.push(c));
      res.on("end", () =>
        risolvi({ stato: res.statusCode, headers: res.headers, corpo: Buffer.concat(pezzi) }));
    });
    req.on("timeout", () => req.destroy(new Error("timeout dopo " + timeout + " ms")));
    req.on("error", rifiuta);
    if (body) req.write(body);
    req.end();
  });
}

/* GET e' l'unico verbo ammesso verso il pannello. Il guard non e' decorativo:
   e' la garanzia che un refactor distratto non possa trasformare questo client
   in qualcosa che scrive sul cassetto fiscale del cliente. */
async function getPanel(rel, token, { raw = false, tentativo = 0 } = {}) {
  const url = rel.startsWith("http") ? rel : PANEL + rel;
  if (!/^https:\/\/fatturazioneelettronica\.aruba\.it\//.test(url))
    throw new Error("host non consentito: " + url);
  const r = await richiesta("GET", url, {
    headers: { Authorization: "Bearer " + token, "Accept-Language": "it-IT,it;q=0.9" },
  });
  if ((r.stato === 429 || r.stato >= 500) && tentativo < 3) {
    const attesa = 1500 * Math.pow(2, tentativo);
    log("HTTP " + r.stato + " su " + rel + " — backoff " + attesa + " ms" +
        (r.stato === 500 ? "  ⚠️ 500 su Aruba = primo sospetto UA/WAF, non 'Aruba giu''" : ""));
    await dorme(attesa);
    return getPanel(rel, token, { raw, tentativo: tentativo + 1 });
  }
  if (raw) return r;
  let j = null;
  try { j = JSON.parse(r.corpo.toString("utf8")); } catch (_) {}
  return { stato: r.stato, json: j, testo: r.corpo.toString("utf8").slice(0, 400), headers: r.headers };
}

/* ---------- credenziali ---------- */
function credenziali() {
  let u = process.env.ARUBA_USER, p = process.env.ARUBA_PASS;
  if (!u || !p) {
    const f = path.join(DIR, "credenziali.json");
    if (fs.existsSync(f)) {
      const j = JSON.parse(fs.readFileSync(f, "utf8"));
      u = u || j.username; p = p || j.password;
    }
  }
  if (!u || !p)
    throw new Error("credenziali assenti: servono ARUBA_USER e ARUBA_PASS (o data/aruba/credenziali.json)");
  return { u, p };
}

/* ---------- rotta 1: direct grant ---------- */
async function login() {
  const { u, p } = credenziali();
  const body = new URLSearchParams({
    grant_type: "password",
    client_id: CLIENT_ID,
    scope: "openid",
    username: u,
    password: p,
  }).toString();
  const r = await richiesta(
    "POST",
    IDP + "/fatt/realms/" + REALM + "/protocol/openid-connect/token",
    { headers: { "Content-Type": "application/x-www-form-urlencoded" }, body }
  );
  const testo = r.corpo.toString("utf8");
  let j = null; try { j = JSON.parse(testo); } catch (_) {}

  if (r.stato === 200 && j && j.access_token) {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(TOKEN_CACHE, JSON.stringify({
      access_token: j.access_token,
      refresh_token: j.refresh_token || null,
      scade: Date.now() + (j.expires_in || 300) * 1000,
      ottenuto: ora(),
    }, null, 2), { mode: 0o600 });
    log("LOGIN OK — utente " + u + " · token " + segreto(j.access_token) +
        " · scade in " + (j.expires_in || "?") + " s · refresh " + (j.refresh_token ? "sì" : "NO"));
    const claims = decodeJwt(j.access_token);
    if (claims) log("claims utili: " + JSON.stringify({
      sub: claims.sub, preferred_username: claims.preferred_username,
      ruoli: (claims.realm_access && claims.realm_access.roles) || null,
      vat: claims.vatCode || claims.vatcode || claims.partitaIva || undefined,
      resto: Object.keys(claims).filter((k) => !["sub","iss","aud","exp","iat","jti","typ","azp","scope","session_state","sid","acr","allowed-origins","realm_access","resource_access","preferred_username"].includes(k)),
    }));
    return j.access_token;
  }

  // Diagnostica: il TIPO di errore dice cosa e' rotto, e non e' la stessa cosa.
  const e = (j && j.error) || "?";
  const d = (j && j.error_description) || testo.slice(0, 200);
  let verdetto;
  if (e === "invalid_grant") verdetto = "credenziali errate, oppure password ancora da cambiare al primo accesso (fallo a mano dal pannello)";
  else if (e === "unauthorized_client") verdetto = "🛑 direct grant NEGATO per questa utenza ⇒ rotta 1 morta, si passa alla rotta 2 (login Playwright una volta + token intercettato)";
  else if (e === "invalid_scope") verdetto = "scope da correggere: prova 'openid general' o 'openid custom-claims'";
  else if (r.stato === 400 && /account is not fully set up|Account is not fully set up/i.test(testo))
    verdetto = "🛑 account non completato: manca il primo accesso umano (cambio password / numero di cellulare)";
  else verdetto = "risposta inattesa dall'IdP";
  throw new Error("LOGIN FALLITO (HTTP " + r.stato + " · " + e + "): " + d + "\n  ⇒ " + verdetto);
}

function decodeJwt(t) {
  try {
    const p = t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(Buffer.from(p, "base64").toString("utf8"));
  } catch (_) { return null; }
}

async function tokenValido() {
  try {
    const c = JSON.parse(fs.readFileSync(TOKEN_CACHE, "utf8"));
    if (c.access_token && c.scade - Date.now() > 30000) return c.access_token;
  } catch (_) {}
  return login();
}

/* ---------- discovery: mappare il backend, non indovinarlo ---------- */
const CANDIDATI = [
  "/api/session-info",
  "/services/frontendconfiguration",
  "/services/invoice/in/list",
  "/services/invoice/in/search",
  "/services/invoice/in/findByUsername",
  "/services/invoice/out/list",
  "/services/invoice/out/search",
  "/services/invoice/in/getInvoiceWithUnsignedFile",
  "/services/invoice/in/download",
  "/services/invoice/in/downloadZip",
  "/services/user/permissions",
  "/services/user/profile",
  "/services/company/list",
];

async function discover() {
  const t = await tokenValido();
  const esiti = [];
  for (const p of CANDIDATI) {
    const r = await getPanel(p, t);
    const nota = r.json ? JSON.stringify(r.json).slice(0, 220) : r.testo.slice(0, 120);
    esiti.push({ path: p, stato: r.stato, nota });
    console.log(String(r.stato).padEnd(4) + p.padEnd(48) + nota);
    await dorme(400); // cortesia: nessun burst sul backend del cliente
  }
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, "discovery.json"), JSON.stringify({ quando: ora(), esiti }, null, 2));
  const vivi = esiti.filter((e) => e.stato === 200);
  log("DISCOVERY: " + vivi.length + "/" + esiti.length + " endpoint rispondono 200 ⇒ data/aruba/discovery.json");
  if (!vivi.length) log("⚠️ nessun 200: il token e' valido ma i path sono altri. Serve la rotta 2 per un giro di sniffing sull'SPA.");
  return esiti;
}

/* ---------- lista: finestra mobile sulla DATA DI RICEZIONE (D-019) ---------- */
async function lista(giorni) {
  const t = await tokenValido();
  const dal = new Date(Date.now() - giorni * 86400000).toISOString().slice(0, 10);
  const al = new Date().toISOString().slice(0, 10);
  log("finestra mobile su data di RICEZIONE: " + dal + " → " + al + " (" + giorni + " giorni)");
  // Le combinazioni di parametri sono ipotesi: il 400 "Input Error" del backend
  // e' informativo, quindi si prova e si registra, non si finge di sapere.
  const forme = [
    (b) => `/services/invoice/${b}/list?startDate=${dal}&endDate=${al}&page=1&size=200`,
    (b) => `/services/invoice/${b}/list?dateFrom=${dal}&dateTo=${al}&page=0&size=200`,
    (b) => `/services/invoice/${b}/search?receptionDateFrom=${dal}&receptionDateTo=${al}&page=0&size=200`,
  ];
  const out = {};
  for (const verso of ["in", "out"]) {
    for (const f of forme) {
      const p = f(verso);
      const r = await getPanel(p, t);
      console.log(String(r.stato).padEnd(4) + p);
      if (r.stato === 200 && r.json) {
        out[verso] = r.json;
        const n = Array.isArray(r.json) ? r.json.length
          : (r.json.result && r.json.result.length) || (r.json.content && r.json.content.length) || "?";
        log("LISTA " + verso + " OK — " + n + " elementi · " + p);
        break;
      }
      await dorme(400);
    }
  }
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, "lista.json"), JSON.stringify({ quando: ora(), dal, al, out }, null, 2));
  if (!out.in && !out.out) {
    log("⚠️ nessuna forma di parametri accettata. NON inventare: si apre la rotta 2 e si guarda la chiamata vera dell'SPA.");
    process.exitCode = 2;
  }
  return out;
}

/* ---------- selftest: cosa si puo' verificare SENZA credenziali ---------- */
async function selftest() {
  let ko = 0;
  const wk = await richiesta("GET", IDP + "/fatt/realms/" + REALM + "/.well-known/openid-configuration");
  const j = JSON.parse(wk.corpo.toString("utf8"));
  const okGrant = (j.grant_types_supported || []).includes("password");
  console.log((wk.stato === 200 && okGrant ? "OK  " : "KO  ") + "realm raggiungibile e grant 'password' dichiarato");
  if (!(wk.stato === 200 && okGrant)) ko++;

  const r = await richiesta("POST", j.token_endpoint, {
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "password", client_id: CLIENT_ID,
      scope: "openid", username: "SELFTEST00000000", password: "x" }).toString(),
  });
  const jt = JSON.parse(r.corpo.toString("utf8"));
  const abil = r.stato === 401 && jt.error === "invalid_grant";
  console.log((abil ? "OK  " : "KO  ") + "direct grant abilitato sul client (atteso invalid_grant, ottenuto " + jt.error + ")");
  if (!abil) ko++;

  const s = await richiesta("GET", PANEL + "/api/session-info");
  const bearer = s.stato === 401 && /Bearer/i.test(String(s.headers["www-authenticate"] || ""));
  console.log((bearer ? "OK  " : "KO  ") + "backend pannello autentica a Bearer JWT");
  if (!bearer) ko++;

  const g = await richiesta("GET", PANEL + "/services/invoice/in/list", {
    headers: { Authorization: "Bearer abc.def.ghi" } });
  const authPrima = g.stato === 401;
  console.log((authPrima ? "OK  " : "KO  ") + "/services/* protetto (401 con token finto, non 400)");
  if (!authPrima) ko++;

  const wafUA = await richiesta("GET", PANEL + "/", { headers: { "User-Agent":
    "Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/128.0.0.0" } });
  const wafOk = wafUA.stato >= 400;
  console.log((wafOk ? "OK  " : "..  ") + "WAF: UA headless → HTTP " + wafUA.stato + " (con UA reale il client usa Chrome desktop)");

  console.log(ko === 0 ? "\nSELFTEST OK — precondizioni della rotta 1 tutte verdi, manca solo l'utenza."
                       : "\nSELFTEST: " + ko + " precondizioni cadute.");
  process.exitCode = ko === 0 ? 0 : 1;
}

/* ---------- main ---------- */
(async function () {
  const cmd = process.argv[2] || "selftest";
  const gArg = (process.argv.find((a) => a.startsWith("--giorni=")) || "").split("=")[1];
  const giorni = Math.max(30, parseInt(gArg || "45", 10)); // mai sotto 30: le differite (D-019)
  try {
    if (cmd === "selftest") await selftest();
    else if (cmd === "login") await login();
    else if (cmd === "discover") await discover();
    else if (cmd === "lista") await lista(giorni);
    else { console.error("comandi: selftest | login | discover | lista [--giorni=N]"); process.exitCode = 64; }
  } catch (e) {
    log("ERRORE: " + e.message);
    process.exitCode = 1;
  }
})();
