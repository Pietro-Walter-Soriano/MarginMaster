#!/usr/bin/env node
/* MEDUZA · test dell'endpoint dati e del guscio servito da database (D-035).
 *
 *   node scripts/check_dati.js
 *
 * Gira contro il Postgres locale (DATABASE_URL_LOCAL) usando la cache che ha scritto
 * `scripts/sync.js`. Non verifico "i dati arrivano": verifico che NON arrivino a chi
 * non deve, e che non arrivino dati FINTI a chi deve. Sono le due cose che, se sbagliate,
 * si scoprono davanti al cliente.
 */
const http = require("http");
const path = require("path");
const fs = require("fs");
const zlib = require("zlib");

const ROOT = path.join(__dirname, "..");
const A = require(path.join(ROOT, "api", "_lib", "auth.js"));

let bad = 0, n = 0;
const fail = m => { console.error("FAIL " + m); bad = 1; };
const ok = m => { n++; console.log("ok   " + m); };

/* connessione: stessa risoluzione di sync.js, nessun default su localhost implicito */
if (!process.env.DATABASE_URL && !process.env.DATABASE_URL_LOCAL) {
  const env = path.join(ROOT, ".env.local");
  const m = fs.existsSync(env) && fs.readFileSync(env, "utf8").match(/^DATABASE_URL_LOCAL=(.+)$/m);
  if (!m) { console.error("✗ nessuna connessione: serve DATABASE_URL o DATABASE_URL_LOCAL in .env.local"); process.exit(1); }
  /* Le virgolette vanno TOLTE: `.env.local` lo scrive Vercel e i valori sono quotati.
   * Con la virgoletta iniziale `pg` non fallisce a parsare, fa peggio: interpreta la
   * stringa come nome host e cerca l'host `base` (da "data-base"), morendo con
   * `getaddrinfo ENOTFOUND base` — un messaggio che non nomina ne' il file ne' la
   * virgoletta. Stessa normalizzazione di scripts/sync.js. */
  process.env.DATABASE_URL = m[1].trim().replace(/^["']|["']$/g, "");
}

const PASS = "demo-password-lunga-1234";
process.env.MEDUZA_USER = "meduza";
process.env.MEDUZA_PASS_HASH = A.hashPassword(PASS);
process.env.MEDUZA_COOKIE_SECRET = "x".repeat(48);

const gate = require(path.join(ROOT, "api", "gate.js"));
const dati = require(path.join(ROOT, "api", "_rotte", "dati.js"));
const DB = require(path.join(ROOT, "api", "_lib", "db.js"));

for (const f of ["cruscotto.html", "app.js"])
  if (!fs.existsSync(path.join(ROOT, "private", f)))
    { console.error(`✗ manca private/${f} — esegui: node scripts/web_guscio.js`); process.exit(1); }

/* Instradamento identico a vercel.json: /api/dati alla sua funzione, tutto il resto al gate.
   Se questo test instradasse diversamente dalla produzione, non proverebbe la produzione. */
const srv = http.createServer((req, res) => {
  const u = String(req.url || "/").split("?")[0];
  const h = u === "/api/dati" ? dati : gate;
  Promise.resolve(h(req, res)).catch(e => { res.statusCode = 500; res.end("errore: " + e.message); });
});

function chiama(opts = {}) {
  return new Promise((risolvi, rifiuta) => {
    const r = http.request({ host: "127.0.0.1", port: srv.address().port,
      path: opts.path || "/", method: opts.method || "GET", headers: opts.headers || {} }, res => {
      const parti = [];
      res.on("data", c => parti.push(c));
      res.on("end", () => risolvi({ status: res.statusCode, headers: res.headers, buf: Buffer.concat(parti) }));
    });
    r.on("error", rifiuta);
    if (opts.body) r.write(opts.body);
    r.end();
  });
}

(async () => {
  await new Promise(r => srv.listen(0, "127.0.0.1", r));

  /* ------------------------------------------------- 1. il guscio non ha dati dentro */
  const guscio = fs.readFileSync(path.join(ROOT, "private", "cruscotto.html"), "utf8");
  !/"fonte"\s*:\s*"aruba"/.test(guscio) && !/\b\d{11}\b/.test(guscio) && guscio.length < 300 * 1024
    ? ok(`guscio: ${(guscio.length / 1024).toFixed(0)} KB, nessuna P.IVA, nessun payload reale (puo' stare in git)`)
    : fail("il guscio contiene dati del cliente o e' troppo grande");
  /var DATA = null|var DATA = \/\*__DATA__\*\/null/.test(guscio) || /var DATA/.test(guscio)
    ? ok("guscio: DATA dichiarato con var (boot.js lo riassegna dopo la fetch)")
    : fail("DATA non riassegnabile: boot.js andrebbe in TypeError");

  /* --------------------------------------- 2. senza cookie: nessun dato, e in JSON */
  const anon = await chiama({ path: "/api/dati?finestra=24m" });
  anon.status === 401 ? ok("GET /api/dati senza cookie -> 401") : fail(`/api/dati senza cookie -> ${anon.status}`);
  /application\/json/.test(anon.headers["content-type"] || "")
    ? ok("il rifiuto e' JSON, non la pagina di login (una fetch non sa leggere HTML)")
    : fail("il 401 di /api/dati non e' JSON: " + anon.headers["content-type"]);
  !/"acquisti"|SERTOURIST|"fonte"/.test(anon.buf.toString())
    ? ok("il 401 non contiene una riga di dati") : fail("il 401 espone dati");

  const anonApp = await chiama({ path: "/app.js" });
  anonApp.status === 401 && !/window\.MEDUZA/.test(anonApp.buf.toString())
    ? ok("GET /app.js senza cookie -> 401 (nemmeno il codice sta fuori dal gate)")
    : fail(`/app.js senza cookie -> ${anonApp.status}`);

  /* cookie forgiato e cookie scaduto: gli stessi due tentativi che si fanno sul gate */
  const forgiato = Buffer.from(JSON.stringify({ u: "meduza", exp: Date.now() + 9e9 })).toString("base64url") + ".xxx";
  (await chiama({ path: "/api/dati?finestra=24m", headers: { Cookie: `mdz=${forgiato}` } })).status === 401
    ? ok("/api/dati con cookie forgiato -> 401") : fail("/api/dati accetta un cookie forgiato");
  const scaduto = (() => {
    const crypto = require("crypto");
    const p = Buffer.from(JSON.stringify({ u: "meduza", exp: Date.now() - 1000 })).toString("base64url");
    return p + "." + crypto.createHmac("sha256", process.env.MEDUZA_COOKIE_SECRET).update(p).digest("base64url");
  })();
  (await chiama({ path: "/api/dati?finestra=24m", headers: { Cookie: `mdz=${scaduto}` } })).status === 401
    ? ok("/api/dati con cookie scaduto -> 401") : fail("/api/dati accetta un cookie scaduto");

  /* ------------------------------------------------------ 3. con cookie valido */
  const val = A.cookieEnv(A.config(process.env));     // formato D-072: {u, s:"env", v:impronta}
  const C = { Cookie: `mdz=${val}` };

  const gz = await chiama({ path: "/api/dati?finestra=24m", headers: Object.assign({ "Accept-Encoding": "gzip" }, C) });
  if (gz.status !== 200) fail(`/api/dati con cookie -> ${gz.status}: ${gz.buf.toString().slice(0, 200)}`);
  else {
    gz.headers["content-encoding"] === "gzip"
      ? ok(`payload servito compresso: ${(gz.buf.length / 1048576).toFixed(2)} MB sul filo`)
      : fail("il payload non e' servito con Content-Encoding: gzip");
    const json = zlib.gunzipSync(gz.buf);
    const p = JSON.parse(json);
    ok(`payload valido: ${(json.length / 1048576).toFixed(2)} MB JSON → ` +
      `${(gz.buf.length / 1048576).toFixed(2)} MB gzip (rapporto ${(json.length / gz.buf.length).toFixed(1)}×)`);
    /* Il muro che questa architettura esiste per abbattere. */
    gz.buf.length < 4_400_000
      ? ok(`sotto il limite serverless di 4,4 MB con margine ${(4_400_000 / gz.buf.length).toFixed(1)}× ` +
           `(inline nell'HTML gli stessi dati non ci stavano)`)
      : fail(`payload compresso ${gz.buf.length} byte: oltre il limite serverless`);
    p.meta.fonte === "aruba"
      ? ok(`meta.fonte=aruba · ${p.meta.periodo.da} → ${p.meta.periodo.a} · ${p.acquisti.length} fatture`)
      : fail(`meta.fonte=${p.meta.fonte}: non sono le fatture vere`);
    p.acquisti.length > 0 && p.acquisti.every(f => f.idSdi)
      ? ok("ogni fattura del payload ha idSdi (citabile, e chiave dell'upsert)")
      : fail("fatture senza idSdi nel payload");
    gz.headers["x-meduza-generato"] && gz.headers["x-meduza-fatture"]
      ? ok(`freschezza in header: generato ${gz.headers["x-meduza-generato"]}, ${gz.headers["x-meduza-fatture"]} fatture (leggibile con curl -I)`)
      : fail("mancano gli header di freschezza");
    /* DUE INTESTAZIONI DISTINTE, e l'API deve dichiararle entrambe (23/09). `Generato` e'
     * l'eta' dei DATI; `Verificato` e' l'ultima passata notturna riuscita. Servono separate
     * perche' nelle notti senza fatture nuove il notturno salta il ricalcolo (caso normale)
     * e `generato` non si muove: misurare "il cron e' vivo?" su di lui faceva comparire al
     * cliente "l'aggiornamento automatico notturno non e' andato a buon fine" a ogni weekend.
     * Se questo header spariste, src/views2.js ricadrebbe sul vecchio comportamento in
     * silenzio e l'allarme falso tornerebbe senza che un test se ne accorga. */
    gz.headers["x-meduza-verificato"]
      ? ok(`X-Meduza-Verificato presente (${gz.headers["x-meduza-verificato"]}): il cruscotto distingue "nessuna fattura nuova" da "notturno morto"`)
      : fail("manca X-Meduza-Verificato: il cartello 'dati non aggiornati' tornerebbe a suonare su ogni salto legittimo del notturno");
    /no-store/.test(gz.headers["cache-control"] || "")
      ? ok("Cache-Control: no-store (dati fiscali dietro cookie, nessuna copia su proxy)")
      : fail("il payload e' cacheabile: " + gz.headers["cache-control"]);
  }

  /* client che non accetta gzip: deve ricevere JSON leggibile, non byte compressi */
  const pieno = await chiama({ path: "/api/dati?finestra=9m", headers: Object.assign({ "Accept-Encoding": "identity" }, C) });
  if (pieno.status !== 200) fail(`/api/dati?finestra=9m -> ${pieno.status}`);
  else {
    !pieno.headers["content-encoding"] && pieno.buf[0] === 0x7b
      ? ok("client senza gzip: JSON in chiaro (il payload viene decompresso, non spedito compresso a caso)")
      : fail("risposta non gzip malformata");
    Number(pieno.headers["content-length"]) === pieno.buf.length
      ? ok("Content-Length coerente col corpo") : fail("Content-Length incoerente");
  }

  /* --------------------------------------------------- 4. parametri e casi limite */
  const fuori = await chiama({ path: "/api/dati?finestra=7m", headers: C });
  fuori.status === 400 && /ammesse/.test(fuori.buf.toString())
    ? ok("finestra non prevista -> 400 con l'elenco delle ammesse (non un 404 che sembra un guasto)")
    : fail(`finestra 7m -> ${fuori.status}`);
  const vuota = await chiama({ path: "/api/dati?finestra=tutto", headers: C });
  vuota.status === 404 || vuota.status === 200
    ? ok(`finestra ammessa ma non sincronizzata -> ${vuota.status} con spiegazione`)
    : fail(`finestra tutto -> ${vuota.status}`);
  const met = await chiama({ method: "POST", path: "/api/dati", headers: C });
  met.status === 405 ? ok("POST /api/dati -> 405") : fail(`POST /api/dati -> ${met.status}`);

  /* --------------------------------- 5. la guardia sulla fonte, provata davvero */
  /* Non basta che il codice contenga l'if: lo si sporca nel database e si verifica che
     l'endpoint rifiuti. Una guardia non provata e' una guardia che si scopre rotta il
     giorno in cui serve. */
  const p = DB.pool();
  await p.query("UPDATE payload_cache SET fonte='sintetico' WHERE finestra='9m'");
  const sporco = await chiama({ path: "/api/dati?finestra=9m", headers: C });
  await p.query("UPDATE payload_cache SET fonte='aruba' WHERE finestra='9m'");
  sporco.status === 409 && !/"acquisti"/.test(sporco.buf.toString())
    ? ok("payload marcato sintetico: 409 e NESSUN dato servito (un cruscotto finto dietro il login reale e' il guasto peggiore)")
    : fail(`payload sintetico -> ${sporco.status}, atteso 409 senza dati`);

  /* ------------------- 5b. la guardia del CONTRATTO, provata davvero (D-049) */
  /* Il difetto che questa guardia chiude: codice nuovo servito su payload vecchio, che
     NON produce un errore da nessuna parte — i campi nuovi arrivano `undefined`, le viste
     li disegnano "—", il cruscotto mente con la faccia sicura di sempre.
     Si SPORCA la colonna e si pretende il rifiuto, come per la fonte: un `if` che nessuno
     ha mai fatto scattare e' un `if` che si scopre rotto il giorno che serve.
     Il valore vero si rilegge e si rimette a posto; NULL (payload pre-D-049) e' un caso
     distinto e va provato anche lui, perche' e' cio' che si trova in un database vecchio. */
  const veroContratto = (await p.query(
    "SELECT contratto FROM payload_cache WHERE finestra='9m'")).rows[0].contratto;
  veroContratto
    ? ok(`il payload in cache dichiara il contratto (${veroContratto}): senza, il controllo non ha nulla da confrontare`)
    : fail("payload_cache.contratto e' NULL: rifai il sync, il controllo di versione e' cieco");

  for (const [valore, come] of [["vecchio-000000", "contratto di un'altra versione"],
                                [null, "contratto assente (payload pre-D-049)"]]) {
    await p.query("UPDATE payload_cache SET contratto=$1 WHERE finestra='9m'", [valore]);
    const r = await chiama({ path: "/api/dati?finestra=9m", headers: C });
    const corpo = r.buf.toString();
    r.status === 409 && !/"acquisti"/.test(corpo) && /sync\.js/.test(corpo)
      ? ok(`${come}: 409, nessun dato, e il messaggio nomina il rimedio (sync.js)`)
      : fail(`${come} -> ${r.status}: atteso 409 senza dati e col rimedio. Corpo: ${corpo.slice(0, 160)}`);
  }
  await p.query("UPDATE payload_cache SET contratto=$1 WHERE finestra='9m'", [veroContratto]);

  /* E il caso buono: rimesso a posto, i dati DEVONO tornare a uscire. Senza questa
     asserzione, una guardia che rifiuta sempre passerebbe le due sopra a pieni voti. */
  const risanato = await chiama({ path: "/api/dati?finestra=9m", headers: C });
  risanato.status === 200 && risanato.headers["x-meduza-contratto"] === veroContratto
    ? ok(`contratto combaciante: 200 e X-Meduza-Contratto=${veroContratto} (leggibile con curl -I)`)
    : fail(`contratto rimesso a posto -> ${risanato.status}, header ${risanato.headers["x-meduza-contratto"]}`);

  /* -------------------------------------- 6. il giro completo come lo fa il browser */
  const pagina = await chiama({ path: "/", headers: C });
  const app = await chiama({ path: "/app.js", headers: C });
  pagina.status === 200 && app.status === 200 && /window\.MEDUZA/.test(app.buf.toString())
    ? ok(`giro completo: guscio ${(pagina.buf.length / 1024).toFixed(0)} KB + app ${(app.buf.length / 1024).toFixed(0)} KB + dati da /api/dati`)
    : fail(`giro completo rotto: pagina ${pagina.status}, app ${app.status}`);
  /\/api\/dati\?finestra=/.test(pagina.buf.toString())
    ? ok("il guscio contiene la fetch verso /api/dati (boot.js incorporato)")
    : fail("il guscio non chiama /api/dati");

  await p.end();
  srv.close();
  console.log(bad ? "\nDATI FAIL" : `\nDATI OK — ${n} asserzioni`);
  process.exit(bad);
})().catch(e => { console.error("errore: " + e.stack); process.exit(1); });
