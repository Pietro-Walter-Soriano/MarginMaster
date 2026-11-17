/* MEDUZA · demo online — unico ingresso. Login, logout e cruscotto passano da qui.
 *
 * Perche' UNA sola funzione invece di piu' route: cosi' non esiste alcun percorso
 * verso l'HTML che non passi dal controllo del cookie. Ogni route in piu' e' un
 * modo in piu' di dimenticare l'`if`.
 *
 * L'HTML sta in `private/`, FUORI dalla web root. Se stesse in `public/`,
 * Vercel lo servirebbe come file statico prima di eseguire qualunque codice: la
 * password sarebbe decorazione, perche' i dati sono inline nel file.
 */
const fs = require("fs");
const path = require("path");
const A = require("./_lib/auth.js");
const DB = require("./_lib/db.js");
const U = require("./_lib/utenti.js");

/* Hash contro cui si verifica la password quando lo username non esiste: scrypt gira
 * comunque, cosi' il tempo di risposta non dice quali nomi sono registrati. Calcolato al
 * primo uso e non al caricamento, per non pagarlo a ogni avvio a freddo. */
let HASH_FINTO = null;
const hashFinto = () => HASH_FINTO || (HASH_FINTO = A.hashPassword("utente-inesistente", "00".repeat(16)));

/* LE API PASSANO DA QUI (D-107). Senza framework Vercel fa di ogni file in api/ una funzione, e sul
 * piano Hobby le funzioni per deploy sono al massimo 12
 * (vercel.com/docs/functions/runtimes#functions-created-per-deployment): con /api/abbattimento
 * eravamo a 12 su 12. Ora la funzione e' una sola, questa: /api/<nome> va al suo handler in
 * api/_rotte/ (i file che cominciano per _ non diventano funzioni), gli handler sono quelli di
 * prima, invariati. Una funzione sola resta calda per tutte le richieste (Fluid compute: piu'
 * richieste nella stessa istanza) invece di dodici che partono a freddo ognuna per conto suo.
 * Ogni handler si carica alla sua prima richiesta: un errore dentro uno di loro rompe quella rotta,
 * non il login ne' le altre. I require sono scritti per esteso, uno per riga: il bundler di Vercel
 * segue solo i nomi scritti, e un nome calcolato non salirebbe nel pacchetto della funzione.
 * Rotta nuova = un file in api/_rotte/ e una riga qui (check_rotte.js lo pretende). */
const ROTTE = {
  abbattimento:    () => require("./_rotte/abbattimento.js"),
  accessi:         () => require("./_rotte/accessi.js"),
  audit:           () => require("./_rotte/audit.js"),
  dati:            () => require("./_rotte/dati.js"),
  fattura:         () => require("./_rotte/fattura.js"),
  fatture:         () => require("./_rotte/fatture.js"),
  foodcost:        () => require("./_rotte/foodcost.js"),
  costi_extra:     () => require("./_rotte/costi_extra.js"),
  budget_spesa:    () => require("./_rotte/budget_spesa.js"),
  fornitori:       () => require("./_rotte/fornitori.js"),
  impatto_reale:   () => require("./_rotte/impatto_reale.js"),
  io:              () => require("./_rotte/io.js"),
  locale:          () => require("./_rotte/locale.js"),
  "lotto-check":   () => require("./_rotte/lotto-check.js"),
  materie_prime:   () => require("./_rotte/materie_prime.js"),
  note_articoli:   () => require("./_rotte/note_articoli.js"),
  ordini:          () => require("./_rotte/ordini.js"),
  ordini_servizio: () => require("./_rotte/ordini_servizio.js"),
  zmenu:           () => require("./_rotte/zmenu.js"),
  zmenu_scelte:    () => require("./_rotte/zmenu_scelte.js"),
  preparazione:    () => require("./_rotte/preparazione.js"),
  preparazioni:    () => require("./_rotte/preparazioni.js"),
  prezzi_base:     () => require("./_rotte/prezzi_base.js"),
  preventivi:      () => require("./_rotte/preventivi.js"),
  reparti:         () => require("./_rotte/reparti.js"),
  sync:            () => require("./_rotte/sync.js"),
  vendite:         () => require("./_rotte/vendite.js"),
};
/* /api/<nome> -> il suo handler, o una risposta JSON se non c'e' o non si carica. `logout` e `gate`
   restano del gate, come prima. Null = non e' una rotta API: prosegue il gate. */
function smista(req, res, url) {
  if (!url.startsWith("/api/") || url === "/api/logout" || url === "/api/gate") return null;
  const nome = url.slice(5).replace(/\/$/, "");
  const json = (codice, errore) => {
    A.headerBase(res);
    res.statusCode = codice;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    return res.end(JSON.stringify({ errore }));
  };
  const carica = Object.prototype.hasOwnProperty.call(ROTTE, nome) ? ROTTE[nome] : null;
  if (!carica) return json(404, "API sconosciuta");
  let h;
  try { h = carica(); } catch (e) {
    console.error("rotta " + nome + ": non si carica:", e && e.message);
    return json(500, "API non disponibile: errore di caricamento");
  }
  return h(req, res);
}

const PRIV = path.join(process.cwd(), "private");
const HTML = path.join(PRIV, "cruscotto.html");
const APP = path.join(PRIV, "app.js");
let _appJs = null;
const _appZ = {};
const zlib = require("zlib");

/* ETICHETTA DELL'AMBIENTE. Scritta una volta e usata sia sul login sia sulla barra:
 * fino a oggi diceva "dati generati, non contabili" in due punti diversi, giusto finche'
 * il cruscotto era sintetico. Ora l'HTML puo' contenere le fatture VERE del cliente, e
 * quella scritta diventerebbe una bugia in senso peggiorativo: farebbe credere a Meduza
 * che i suoi numeri sono inventati, e ai suoi occhi svaluterebbe l'unica cosa vera che
 * abbiamo. La si dichiara con la variabile MEDUZA_FONTE=reale al deploy. Default:
 * sintetico, cioe' l'ipotesi prudente — se qualcuno dimentica la variabile, il cruscotto
 * si sottovaluta invece di spacciarsi per contabile.
 *
 * 22/09: in ambiente REALE l'etichetta e' vuota su entrambi i punti (barra e piede del login).
 * Il disclaimer serviva quando il cruscotto era sintetico e c'era un equivoco da evitare; su
 * dati veri ripeteva una cosa che il cliente sa (i ricavi non ci sono perche' manca il POS) e
 * faceva sembrare una demo un prodotto in produzione. Il limite resta dichiarato dove conta
 * davvero: nel cruscotto, accanto ai numeri che non ci sono. In DEMO entrambe le scritte
 * restano: la', l'equivoco "questi numeri sono i miei" e' reale e va disinnescato. */
const FONTE_REALE = String(process.env.MEDUZA_FONTE || "").toLowerCase() === "reale";
const ETICHETTA = FONTE_REALE
  ? { piede: "",
      barra: "" }
  : { piede: "Dati dimostrativi generati, non contabili.",
      barra: "Demo Meduza — dati generati, non contabili" };

/* Freno anti-forza-bruta, best effort. In serverless la memoria non e' condivisa
 * fra istanze ne' garantita fra invocazioni: NON e' una difesa forte, e non la
 * spaccio per tale. Serve a rendere non praticabile il tentativo automatico
 * banale. La difesa vera e' che la password non e' indovinabile. */
const tentativi = new Map();
const FINESTRA = 15 * 60 * 1000, MAX = 8;

function ip(req) {
  return String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "?";
}
function troppiTentativi(k) {
  const t = tentativi.get(k);
  if (!t || Date.now() - t.t0 > FINESTRA) return false;
  return t.n >= MAX;
}
function segnaFallimento(k) {
  const t = tentativi.get(k);
  if (!t || Date.now() - t.t0 > FINESTRA) tentativi.set(k, { n: 1, t0: Date.now() });
  else t.n++;
  if (tentativi.size > 500) tentativi.clear();      // niente crescita illimitata
}

const esc = s => String(s).replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* Iniziali dell'avatar (D-122): prima lettera del primo e dell'ultimo nome, come i profili
 * Google. "Tony D'Ambrosio" -> "TD" (l'apostrofo non e' una lettera), "meduza" -> "M". */
function iniziali(nome) {
  const p = String(nome || "").trim().split(/\s+/).filter(Boolean);
  const l = s => (s.match(/[\p{L}\p{N}]/u) || [""])[0];
  return ((p.length ? l(p[0]) : "") + (p.length > 1 ? l(p[p.length - 1]) : "")).toUpperCase() || "?";
}

function paginaLogin(avviso) {
  return `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Gestionale</title><style>
:root{--bg:#0d1117;--panel:#151b23;--line:#28313d;--tx:#e6edf3;--tx2:#9aa7b4;--acc:#58a6ff;--bad:#f85149}
*{box-sizing:border-box}html,body{margin:0;height:100%}
body{background:var(--bg);color:var(--tx);display:flex;align-items:center;justify-content:center;
font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;padding:20px}
form{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:28px;width:100%;max-width:340px}
.logo-box{display:flex;align-items:center;justify-content:center;gap:14px;margin-bottom:18px}
.logo-box img{height:36px;max-width:42%;object-fit:contain;filter:brightness(0) invert(1)}
.logo-box .sep{color:var(--tx2);font-size:30px;font-weight:300;line-height:1}
h1{margin:0 0 14px;font-size:19px;text-align:center}p.s{margin:0 0 22px;color:var(--tx2);font-size:12.5px;text-align:center}
label{display:block;font-size:12px;color:var(--tx2);margin:14px 0 5px;text-transform:uppercase;letter-spacing:.4px}
input{width:100%;padding:10px 12px;background:#0d1117;border:1px solid var(--line);border-radius:8px;
color:var(--tx);font-size:15px}input:focus{outline:none;border-color:var(--acc)}
button{width:100%;margin-top:20px;padding:11px;background:var(--acc);color:#06121f;border:0;border-radius:8px;
font-size:14.5px;font-weight:600;cursor:pointer}button:hover{filter:brightness(1.08)}
.err{margin-top:16px;padding:9px 11px;background:rgba(248,81,73,.12);border:1px solid rgba(248,81,73,.4);
border-radius:7px;color:var(--bad);font-size:12.5px}
.ft{margin-top:20px;padding-top:14px;border-top:1px solid var(--line);color:#6b7885;font-size:11.5px}
</style></head><body>
<form method="POST" action="/">
<h1>Gestionale</h1>
<div class="logo-box"><img src="/logo-tuka.png" alt="Tuka"><span class="sep" aria-hidden="true">|</span><img src="/logo-meduza.png" alt="Meduza"></div>
<p class="s">Accesso riservato${FONTE_REALE ? "" : " \u2014 ambiente dimostrativo"}</p>
<label for="u">Utente</label><input id="u" name="utente" autocomplete="username" autocapitalize="none" autofocus required>
<label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required>
<button type="submit">Entra</button>
${avviso ? `<div class="err">${esc(avviso)}</div>` : ""}
<div class="ft">${ETICHETTA.piede ? esc(ETICHETTA.piede) + " " : ""}Sessione valida 12 ore.</div>
</form></body></html>`;
}

function paginaErrore(msg) {
  return `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><title>Meduza · Errore</title>
<style>body{background:#0d1117;color:#e6edf3;font:14px/1.6 system-ui,sans-serif;padding:40px;max-width:620px;margin:auto}
code{background:#151b23;padding:2px 6px;border-radius:4px;color:#f85149}</style></head><body>
<h2>Demo non configurata</h2><p>${esc(msg)}</p>
<p style="color:#9aa7b4">Le variabili si impostano nel pannello Vercel (Settings → Environment Variables).
Si generano con <code>node scripts/web_hash.js</code>.</p></body></html>`;
}

function leggiBody(req) {
  return new Promise((risolvi, rifiuta) => {
    if (req.body != null) return risolvi(req.body);            // Vercel puo' averlo gia' letto
    let d = "", troppo = false;
    req.on("data", c => {
      d += c;
      if (d.length > 4096) { troppo = true; req.destroy(); }    // un form di login non pesa 4 KB
    });
    req.on("end", () => troppo ? rifiuta(new Error("body troppo grande")) : risolvi(d));
    req.on("error", rifiuta);
  });
}

function campi(body) {
  if (body && typeof body === "object") return body;
  const p = new URLSearchParams(String(body || ""));
  return { utente: p.get("utente") || "", password: p.get("password") || "" };
}

/* ------------------------------------------------------------------ handler */

module.exports = async function gate(req, res) {
  /* prima di tutto: un handler API fa da se' intestazioni, configurazione e permessi */
  const api = smista(req, res, String(req.url || "/").split("?")[0]);
  if (api !== null) return api;
  A.headerBase(res);
  const cfg = A.config(process.env);
  const https = (req.headers["x-forwarded-proto"] || "http") === "https";

  if (cfg.errore) {                                  // nessun fallback: la demo non parte
    res.statusCode = 503;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.end(paginaErrore(cfg.errore));
  }

  const url = String(req.url || "/").split("?")[0];

  if (url === "/logout" || url === "/api/logout") {
    A.setCookie(res, "", https);
    res.statusCode = 302;
    res.setHeader("Location", "/");
    return res.end();
  }

  /* ---- POST: tentativo di login ---- */
  if (req.method === "POST") {
    const chiave = ip(req);
    if (troppiTentativi(chiave)) {
      res.statusCode = 429;
      res.setHeader("Retry-After", "900");
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.end(paginaLogin("Troppi tentativi. Riprova fra qualche minuto."));
    }
    let f;
    try { f = campi(await leggiBody(req)); }
    catch { res.statusCode = 413; return res.end("richiesta troppo grande"); }

    const nome = String(f.utente || "").trim();
    const pass = String(f.password || "");
    // account di emergenza: utente e password si verificano SEMPRE entrambi, un
    // cortocircuito sull'utente sbagliato direbbe a un attaccante quale dei due ha indovinato.
    const utenteOk = A.eqSicuro(nome, cfg.utente);
    const passOk = A.verificaPassword(pass, cfg.hash);

    let cookie = null, dbGiu = false;
    if (utenteOk && passOk) cookie = A.cookieEnv(cfg);
    else if (!utenteOk) {
      /* Utenti del database (D-072). Lo username si confronta minuscolo: sul telefono la
         prima lettera maiuscola la mette la tastiera, non la persona. Il nome di emergenza
         non puo' esistere nella tabella (lo vieta /api/accessi), quindi un nome che ha
         combaciato sopra non si cerca qui. */
      const username = nome.toLowerCase();
      const p = DB.pool();
      let u = null;
      if (p && A.USERNAME.test(username)) {
        try { u = await U.perLogin(p, A.tenant(), username); }
        catch (e) { dbGiu = true; }
      }
      const ok = A.verificaPassword(pass, u ? u.hash : hashFinto());
      if (u && ok && u.attivo) {
        cookie = A.creaCookie(u.username, cfg.secret, { s: "db", v: u.sessione });
        try { await U.segnaAccesso(p, A.tenant(), u.username); }
        catch (e) { /* l'ultimo accesso e' un'informazione, non un requisito per entrare */ }
      }
    }

    if (!cookie) {
      await new Promise(r => setTimeout(r, 400 + Math.floor(Math.random() * 300)));
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      /* Database giu': non e' un tentativo sbagliato, e dirlo "password errata" farebbe
         riprovare la persona fino al blocco dei tentativi. */
      if (dbGiu) {
        res.statusCode = 503;
        return res.end(paginaLogin("Accesso momentaneamente non disponibile: il database non risponde. Riprova fra un minuto."));
      }
      segnaFallimento(chiave);
      res.statusCode = 401;
      return res.end(paginaLogin("Utente o password non validi."));
    }
    tentativi.delete(chiave);
    A.setCookie(res, cookie, https);
    res.statusCode = 303;                            // 303: il refresh non ripete il POST
    res.setHeader("Location", "/");
    return res.end();
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET, HEAD, POST");
    return res.end("metodo non consentito");
  }

  /* ---- GET: senza sessione valida si vede solo il login ---- */
  let sess;
  try { sess = await A.sessione(req, cfg); }
  catch (e) {
    res.statusCode = 503;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.end(paginaLogin("Accesso momentaneamente non disponibile: il database non risponde. Riprova fra un minuto."));
  }
  if (!sess) {
    res.statusCode = 401;                            // 401, non 200: la risposta e' un rifiuto
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.end(paginaLogin(null));
  }

  /* ---- /app.js: le viste, servite DOPO il controllo del cookie ----
   * Sta qui e non nella web root per la stessa ragione dell'HTML: qualunque cosa nella
   * web root Vercel la serve prima di eseguire codice. `app.js` non contiene dati del
   * cliente — e' codice — ma darlo in pasto al mondo regala la struttura interna del
   * cruscotto a chiunque, e soprattutto crea l'abitudine a mettere file "innocui"
   * fuori dal gate. Il giorno in cui uno di quei file smette di essere innocuo,
   * nessuno rifara' il ragionamento.
   *
   * ATTENZIONE, QUESTA E' LA RIGA CHE E' STATA FALSA PER GIORNI (corretta il 17/09):
   * non basta che `private/` non sia `public/`. Senza `outputDirectory` in vercel.json
   * la web root e' LA RADICE DEL REPO — il default e' "public/ se esiste, altrimenti la
   * radice" — e `/private/app.js` rispondeva **200 senza cookie**, misurato in produzione.
   * Cio' che tiene in piedi questo blocco e' `outputDirectory: "static"`, con `static/`
   * che contiene solo robots.txt. Se qualcuno lo togliesse, il controllo qui sotto
   * resterebbe scritto e diventerebbe di nuovo aggirabile: la difesa e' in vercel.json,
   * non in questo file. `scripts/check_web.js` e `check_deploy.js` lo asseriscono.
   * Il controllo del cookie e' SOPRA questo blocco, non sotto: cosi' un ramo nuovo
   * aggiunto qui non puo' saltarlo per distrazione. */
  if (url === "/app.js") {
    /* letto una volta per istanza calda: il file non cambia fra un deploy e l'altro */
    let js = _appJs;
    try { if (js == null) js = _appJs = fs.readFileSync(APP, "utf8"); }
    catch {
      res.statusCode = 503;
      res.setHeader("Content-Type", "application/javascript; charset=utf-8");
      return res.end("console.error('app.js assente nel deploy: esegui node scripts/web_guscio.js');");
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    /* `no-store` anche sul codice: e' dietro un cookie di sessione, e una copia in
     * cache CDN sarebbe una copia raggiungibile senza quel cookie. */
    res.setHeader("Cache-Control", "no-store, private");
    res.setHeader("Vary", "Accept-Encoding");
    /* Compresso una volta per istanza: 1,3 MB diventano ~310 KB (brotli) o ~400 KB (gzip). Il corpo e' lo stesso per tutti. */
    const ae = String(req.headers["accept-encoding"] || "");
    const enc = /\bbr\b/i.test(ae) ? "br" : /\bgzip\b/i.test(ae) ? "gzip" : null;
    let corpo = js;
    if (enc) {
      if (!_appZ[enc]) _appZ[enc] = enc === "br" ? zlib.brotliCompressSync(js, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }) : zlib.gzipSync(js, { level: 9 });
      corpo = _appZ[enc];
      res.setHeader("Content-Encoding", enc);
    }
    res.setHeader("Content-Length", String(Buffer.byteLength(corpo)));
    if (req.method === "HEAD") return res.end();
    return res.end(corpo);
  }

  /* ---- libreria di stampa NIIMBOT (D-226) ----
   * niimbluelib (MIT) e' codice di terzi, non dati: ma vale la regola di app.js, niente nella web root
   * pubblica. Sta in private/ e si serve qui, DOPO il controllo del cookie. Nome con la versione dentro:
   * un aggiornamento e' un file nuovo, non una cache da invalidare. */
  if (url === "/niimbluelib-0.49.1.min.js") {
    let js;
    try { js = fs.readFileSync(path.join(PRIV, "niimbluelib-0.49.1.min.js")); }
    catch { res.statusCode = 404; res.setHeader("Content-Type", "text/plain; charset=utf-8"); return res.end("libreria di stampa assente nel deploy"); }
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    res.setHeader("Cache-Control", "no-store, private");
    res.setHeader("Content-Length", String(js.length));
    if (req.method === "HEAD") return res.end();
    return res.end(js);
  }

  /* ---- autenticato: si serve il cruscotto ---- */
  let html;
  try { html = fs.readFileSync(HTML, "utf8"); }
  catch {
    res.statusCode = 503;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.end(paginaErrore("cruscotto non presente nel deploy: manca private/cruscotto.html (esegui: node scripts/web_guscio.js)"));
  }

  /* Chi e' entrato, detto a schermo (D-072): con piu' account sullo stesso telefono di
   * servizio, "perche' non vedo il Cruscotto?" ha quasi sempre come risposta "sei entrato
   * come qualcun altro". L'account di emergenza si dichiara come tale, perche' non deve
   * diventare l'account di tutti i giorni.
   * Dal 12/10 (D-122) non e' piu' una barra in cima: e' l'avatar con le iniziali in alto a
   * destra, e nome, livello ed `Esci` stanno nel suo menu. Resta scritto QUI, sul server, e
   * non da app.js: `Esci` e' l'unico modo di chiudere la sessione e deve esserci anche se le
   * viste non partono. Il menu e' un <details>: si apre senza JS. */
  const nome = sess.fonte === "env" ? sess.utente : sess.nome;
  const chi = sess.fonte === "env" ? "account di emergenza (livello 1)" : `livello ${sess.livello}`;
  const profilo = `<details class="mdz-menu" id="mdz-utente">`
    + `<summary class="mdz-av" title="${esc(nome)} · ${esc(chi)}" aria-label="Account: ${esc(nome)}">${esc(iniziali(nome))}</summary>`
    + `<div class="mdz-pop"><div class="mdz-chi"><b>${esc(nome)}</b><span id="mdz-chi">${esc(chi)}</span></div>`
    + (ETICHETTA.barra ? `<div class="mdz-nota">${esc(ETICHETTA.barra)}</div>` : "")
    + `<a class="mdz-esci" href="/logout">Esci</a></div></details>`;
  /* SELETTORE DEL LOCALE (D-165). Solo per chi puo' entrare in piu' di un locale. Sta qui, sul server, come
   * l'avatar: deve funzionare anche se app.js non parte. Il clic chiede /api/locale (che rilegge i permessi dal
   * database e rifiuta un locale non consentito) e ricarica la pagina: i dati si rileggono col cookie nuovo. */
  const locali = Array.isArray(sess.locali) ? sess.locali : [];
  const attivoNome = (locali.find(l => l.id === sess.locale) || { nome: sess.locale || "" }).nome;
  const selettore = locali.length > 1
    ? `<div class="mdz-loc" id="mdz-loc" role="group" aria-label="Locale">`
      + locali.map(l => `<button type="button" data-loc="${esc(l.id)}"${l.id === sess.locale ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"'}>${esc(l.nome)}</button>`).join("")
      + `</div>`
    : "";
  const scriptLoc = locali.length > 1 ? `<script>(function(){var g=document.getElementById("mdz-loc");if(!g)return;`
    + `g.addEventListener("click",function(e){var b=e.target.closest("button[data-loc]");if(!b||b.classList.contains("on"))return;`
    + `g.classList.add("busy");fetch("/api/locale",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},`
    + `body:JSON.stringify({locale:b.getAttribute("data-loc")})}).then(function(r){if(r.ok){try{sessionStorage.setItem("mdz-vista-locale",JSON.stringify(window.MEDUZA_STATO_VISTA?window.MEDUZA_STATO_VISTA():{}))}catch(x){}location.reload()}`
    + `else{g.classList.remove("busy");alert("Locale non disponibile per questo account.")}}).catch(function(){g.classList.remove("busy")})});})();</script>`
    : "";
  /* Logo del locale attivo: static/logo-<id>.png se esiste fra quelli noti, altrimenti quello di sempre. */
  const LOGHI = { tuka: "Tuka", meduza: "Meduza" };
  /* Finche' il tenant storico si chiama ancora `meduza` (e contiene i dati di Tuka) il logo di Meduza sarebbe
     sbagliato: il logo per locale vale solo quando esiste anche il tenant `tuka`, cioe' dopo la rinomina. */
  const rinominato = locali.some(l => l.id === "tuka");
  const logoId = rinominato && Object.prototype.hasOwnProperty.call(LOGHI, sess.locale) ? sess.locale : "tuka";
  /* I permessi arrivano all'app qui, nella pagina, e non da una fetch in piu': boot.js
   * deve sapere PRIMA di chiedere /api/dati se ha diritto a chiederlo. Servono solo a
   * non disegnare cio' che il server rifiuterebbe: il controllo vero resta nelle API.
   * `<` escapato: un nome con "</script>" non deve poter chiudere il tag. */
  const perApp = JSON.stringify({ utente: sess.utente, nome: sess.nome, livello: sess.livello,
    fonte: sess.fonte, permessi: sess.permessi, nascoste: sess.nascoste || [], locale: sess.locale, locali: sess.locali }).replace(/</g, "\\u003c");
  const script = `<script>window.MEDUZA_SESSIONE=${perApp};</script>`;
  /* Titolo della scheda del browser: solo «Gestionale», uguale per tutti i locali (richiesta di Walter, 21/10). */
  html = html.replace(/<title>[^<]*<\/title>/, () => "<title>Gestionale</title>");
  html = html.replace('<img src="/logo-tuka.png" alt="Tuka" class="logo">',
    () => `<img src="/logo-${logoId}.png" alt="${esc(LOGHI[logoId])}" class="logo">`);

  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  if (req.method === "HEAD") return res.end();
  /* replace con una funzione e non con una stringa: nella stringa di sostituzione `$&` e
     `$'` sono comandi, e un nome utente che li contiene incollerebbe pezzi della pagina. */
  return res.end(html.replace("<!--mdz-utente-->", () => selettore + profilo).replace("<body>", () => "<body>" + script).replace("</body>", () => scriptLoc + "</body>"));
};

module.exports.ROTTE = ROTTE;
