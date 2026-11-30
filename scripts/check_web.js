#!/usr/bin/env node
/* MEDUZA · test dell'accesso alla demo online.
 *
 * Non verifico "la pagina si apre". Verifico che NON si apra a chi non deve:
 * una password che si puo' aggirare e' peggio di nessuna password, perche'
 * produce fiducia falsa. Ogni asserzione qui sotto e' un modo concreto di
 * entrare senza credenziali; devono fallire tutte.
 */
const http = require("http");
const path = require("path");
const fs = require("fs");

const ROOT = path.join(__dirname, "..");
const A = require(path.join(ROOT, "api", "_lib", "auth.js"));

let bad = 0, n = 0;
const fail = m => { console.error("FAIL " + m); bad = 1; };
const ok = m => { n++; console.log("ok   " + m); };

/* ------------------------------------------------------ ambiente di prova */
const PASS = "demo-password-lunga-1234";
process.env.MEDUZA_USER = "meduza";
process.env.MEDUZA_PASS_HASH = A.hashPassword(PASS);
process.env.MEDUZA_COOKIE_SECRET = "x".repeat(48);

const gate = require(path.join(ROOT, "api", "gate.js"));

if (!fs.existsSync(path.join(ROOT, "private", "cruscotto.html")))
  { console.error("✗ manca private/cruscotto.html — esegui: node scripts/web_build.js"); process.exit(1); }

/* --------------------------------------------------------- primitive cripto */
A.verificaPassword(PASS, process.env.MEDUZA_PASS_HASH)
  ? ok("hash scrypt: accetta la password giusta") : fail("hash non accetta la password giusta");
!A.verificaPassword(PASS + "x", process.env.MEDUZA_PASS_HASH) &&
!A.verificaPassword(PASS.slice(0, -1), process.env.MEDUZA_PASS_HASH) &&
!A.verificaPassword("", process.env.MEDUZA_PASS_HASH)
  ? ok("hash scrypt: rifiuta variante, troncata e vuota") : fail("hash accetta una password sbagliata");
A.hashPassword(PASS) !== A.hashPassword(PASS)
  ? ok("hash con salt casuale: due hash della stessa password differiscono")
  : fail("hash deterministico: manca il salt");

const S = process.env.MEDUZA_COOKIE_SECRET;
const buono = A.creaCookie("meduza", S);
A.leggiCookie(buono, S) === "meduza" ? ok("cookie firmato: valido riconosciuto") : fail("cookie valido non riconosciuto");
A.leggiCookie(buono, "y".repeat(48)) === null
  ? ok("cookie con segreto diverso: rifiutato (ruotare il segreto chiude le sessioni)")
  : fail("cookie accettato con un altro segreto");
A.leggiCookie(buono.slice(0, -3) + "AAA", S) === null
  ? ok("cookie con firma manomessa: rifiutato") : fail("firma manomessa accettata");
// payload riscritto a mano: e' il tentativo ovvio, deve morire sulla firma
const finto = Buffer.from(JSON.stringify({ u: "meduza", exp: Date.now() + 9e9 })).toString("base64url");
A.leggiCookie(finto + ".qualunquecosa", S) === null
  ? ok("cookie forgiato senza segreto: rifiutato") : fail("cookie forgiato accettato");
// scaduto: firma valida, tempo passato
const scaduto = (() => {
  const p = Buffer.from(JSON.stringify({ u: "meduza", exp: Date.now() - 1000 })).toString("base64url");
  const crypto = require("crypto");
  return p + "." + crypto.createHmac("sha256", S).update(p).digest("base64url");
})();
A.leggiCookie(scaduto, S) === null ? ok("cookie scaduto: rifiutato anche con firma valida") : fail("cookie scaduto accettato");

/* ------------------------------------------------------------ server locale */
const srv = http.createServer((req, res) => gate(req, res).catch(e => {
  res.statusCode = 500; res.end("errore: " + e.message);
}));

function chiama(opts = {}) {
  return new Promise((risolvi, rifiuta) => {
    const porta = srv.address().port;
    const r = http.request({ host: "127.0.0.1", port: porta, path: opts.path || "/",
      method: opts.method || "GET", headers: opts.headers || {} }, res => {
      let b = "";
      res.on("data", c => (b += c));
      res.on("end", () => risolvi({ status: res.statusCode, headers: res.headers, body: b }));
    });
    r.on("error", rifiuta);
    if (opts.body) r.write(opts.body);
    r.end();
  });
}

const CRUSCOTTO = '<nav id="nav"';   // marcatore del cruscotto: la pagina di login non lo contiene

(async () => {
  await new Promise(r => srv.listen(0, "127.0.0.1", r));

  /* --- 1. senza cookie non si vede il cruscotto, su nessun percorso --- */
  for (const p of ["/", "/index.html", "/cruscotto.html", "/private/cruscotto.html",
                   "/../private/cruscotto.html", "/?x=1", "/api/gate", "/qualsiasi/cosa"]) {
    const r = await chiama({ path: p });
    if (r.body.includes(CRUSCOTTO)) { fail(`GET ${p} espone il cruscotto senza login`); continue; }
    if (r.status !== 401) { fail(`GET ${p} -> ${r.status}, atteso 401`); continue; }
    ok(`GET ${p} -> 401, solo la pagina di login`);
  }

  /* --- 2. la risposta anonima non deve contenere dati --- */
  const anon = await chiama({ path: "/" });
  !/"acquisti"|"fatture"|DATI\s*=|window\.__/.test(anon.body) && anon.body.length < 6000
    ? ok(`pagina di login: ${anon.body.length} byte, nessun dato incorporato`)
    : fail("la pagina di login contiene dati o e' sospettosamente grande");
  /no-store/.test(anon.headers["cache-control"] || "") && /noindex/.test(anon.headers["x-robots-tag"] || "")
    ? ok("header: no-store + noindex (niente cache CDN, niente indicizzazione)")
    : fail("header di cache/robots mancanti: " + JSON.stringify(anon.headers["cache-control"]));

  /* --- 3. credenziali sbagliate --- */
  const post = body => chiama({ method: "POST", path: "/", body,
    headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(body) } });

  for (const [etichetta, body] of [
    ["password sbagliata", "utente=meduza&password=sbagliata12345"],
    ["utente sbagliato", `utente=altro&password=${encodeURIComponent(PASS)}`],
    ["campi vuoti", "utente=&password="],
    ["password vuota", "utente=meduza&password="],
    ["hash al posto della password", `utente=meduza&password=${encodeURIComponent(process.env.MEDUZA_PASS_HASH)}`],
  ]) {
    const r = await post(body);
    const cookie = String(r.headers["set-cookie"] || "");
    if (r.status === 303 || /mdz=[A-Za-z0-9]/.test(cookie)) { fail(`login con ${etichetta} ACCETTATO`); continue; }
    if (r.status !== 401) { fail(`login con ${etichetta} -> ${r.status}, atteso 401`); continue; }
    ok(`login rifiutato: ${etichetta}`);
  }

  /* --- 4. credenziali giuste: si entra, e solo allora si vede il cruscotto --- */
  const body = `utente=meduza&password=${encodeURIComponent(PASS)}`;
  const login = await post(body);
  if (login.status !== 303) { fail(`login corretto -> ${login.status}, atteso 303`); }
  else ok("login corretto -> 303 verso / (il refresh non ripete il POST)");

  const sc = String(login.headers["set-cookie"] || "");
  /HttpOnly/i.test(sc) && /SameSite=Lax/i.test(sc) && /Path=\//.test(sc)
    ? ok("cookie: HttpOnly + SameSite=Lax (non leggibile da JS, non inviato cross-site)")
    : fail("attributi del cookie insufficienti: " + sc);
  !new RegExp(PASS).test(sc) && !new RegExp(PASS).test(login.body)
    ? ok("la password non compare nel cookie ne' nella risposta")
    : fail("la password compare nella risposta: perdita di segreto");

  const val = (sc.match(/mdz=([^;]+)/) || [])[1];
  const dentro = await chiama({ path: "/", headers: { Cookie: `mdz=${val}` } });
  dentro.status === 200 && dentro.body.includes(CRUSCOTTO)
    ? ok(`con cookie valido: 200 e cruscotto servito (${(dentro.body.length / 1024).toFixed(0)} KB)`)
    : fail(`con cookie valido -> ${dentro.status}, cruscotto ${dentro.body.includes(CRUSCOTTO)}`);
  /* «Esci» lo scrive il gate al posto di un segnaposto dell'HTML (D-122): se il segnaposto
     sparisse dal guscio, la sessione non si chiuderebbe piu' da nessuna parte. */
  dentro.body.includes('href="/logout"') && !dentro.body.includes("<!--mdz-utente-->")
    ? ok("avatar con «Esci» al posto del segnaposto: la sessione si chiude dal menu")
    : fail("manca «Esci»: il segnaposto <!--mdz-utente--> non c'e' nel guscio o non e' stato sostituito");
  dentro.body.includes("dati generati, non contabili")
    ? ok("banda 'dati generati, non contabili' iniettata: il cliente non confonde la demo con la contabilita'")
    : fail("manca l'avviso sui dati dimostrativi");

  /* --- 5. logout: il cookie viene invalidato lato browser --- */
  const out = await chiama({ path: "/logout", headers: { Cookie: `mdz=${val}` } });
  out.status === 302 && /Max-Age=0/.test(String(out.headers["set-cookie"] || ""))
    ? ok("logout -> 302 e cookie azzerato (Max-Age=0)") : fail("logout non azzera il cookie");

  /* --- 6. metodi non previsti --- */
  for (const m of ["PUT", "DELETE", "PATCH"]) {
    const r = await chiama({ method: m, path: "/" });
    r.status === 405 ? ok(`${m} -> 405`) : fail(`${m} -> ${r.status}, atteso 405`);
  }

  /* --- 7. senza configurazione la demo NON parte (nessun fallback) --- */
  const salva = process.env.MEDUZA_PASS_HASH;
  delete process.env.MEDUZA_PASS_HASH;
  const senza = await chiama({ path: "/" });
  senza.status === 503 && !senza.body.includes(CRUSCOTTO)
    ? ok("senza MEDUZA_PASS_HASH -> 503, mai il cruscotto (nessuna password di default)")
    : fail(`senza hash -> ${senza.status}, cruscotto ${senza.body.includes(CRUSCOTTO)}`);
  process.env.MEDUZA_PASS_HASH = salva;

  const salvaS = process.env.MEDUZA_COOKIE_SECRET;
  process.env.MEDUZA_COOKIE_SECRET = "corto";
  const corto = await chiama({ path: "/" });
  corto.status === 503 ? ok("segreto piu' corto di 32 caratteri -> 503") : fail("segreto corto accettato");
  process.env.MEDUZA_COOKIE_SECRET = salvaS;

  /* --- 8. nessun blocco sui tentativi ripetuti (D-306) --- */
  let visto429 = false;
  for (let i = 0; i < 12; i++) {
    const r = await post("utente=meduza&password=***" + i);
    if (r.status === 429) { visto429 = true; break; }
  }
  !visto429 ? ok("dopo 12 tentativi falliti nessun 429: il login non si blocca piu'")
            : fail("il login si blocca ancora dopo troppi tentativi");

  /* --- 9. il deploy non deve portare la knowledge base --- */
  /* Riscritto DUE volte il 17/09, e la seconda volta e' il punto.
     1a stesura: "`.vercelignore` contiene la riga DECISIONS.md" — test debole, passava per i
        nomi che qualcuno aveva gia' pensato e taceva su quello nuovo.
     2a stesura: "la prima riga e' `/*`", cioe' un'allowlist.
     3a (questa): l'allowlist e' stata SMONTATA da D-053 perche' impediva di creare cartelle
        nuove, e chi non ha il Pi non poteva accorgersene (un file che non sale non produce
        errori). Questa asserzione ha quindi accusato `.vercelignore` corretto, esattamente
        come il cancello del manifest accusava i file giusti il 16/09 (D-042): **un controllo
        scritto sulla forma di ieri diventa un falso rosso il giorno dopo**, e un falso rosso
        insegna a ignorare il controllo.
     Qui si asserisce cio' che la difesa deve GARANTIRE, non la forma che ha oggi: le red line
     sono escluse, e la garanzia vera (guardare i byte) e' quella provata dal blocco [4] di
     `check_deploy.js` via `check_carico.js`. Un elenco di righe in un file di configurazione
     non e' una misura: e' una dichiarazione d'intenti. */
  const vi = fs.readFileSync(path.join(ROOT, ".vercelignore"), "utf8");
  const righe = vi.split("\n").map(s => s.trim()).filter(s => s && !s.startsWith("#"));

  /* Cio' che NON deve mai comparire come PERMESSO (`!riga`). Con la denylist misurata non c'e'
     piu' un `/*` che escluda tutto per default, quindi un `!data` scritto per distrazione
     riaprirebbe davvero la porta: questa e' la riga che nessun refactor deve poter aggiungere. */
  const vietati = ["!data", "!data/", "!DECISIONS.md", "!STATE.md", "!USER.md", "!memory",
                   "!memory/", "!.env", "!.env.local", "!tmp", "!tmp/"];
  const ammessiPerErrore = vietati.filter(v => righe.includes(v));
  ammessiPerErrore.length === 0
    ? ok("nessun permesso esplicito (`!riga`) per data/, knowledge base, .env o tmp/")
    : fail("`.vercelignore` ammette cose che devono restare sul Pi: " + ammessiPerErrore.join(", "));

  /* La difesa NON puo' essere il solo `.vercelignore`: la garanzia e' che il carico venga
     ispezionato dentro il build. Si asserisce che il passo esista e che sia agganciato, non
     che funzioni — farlo fallire e' compito di `check_deploy.js` [4], che e' il solo posto in
     cui provarlo ha senso (serve una copia del repo). */
  const bv = fs.readFileSync(path.join(ROOT, "scripts", "build_vercel.sh"), "utf8");
  fs.existsSync(path.join(ROOT, "scripts", "check_carico.js")) && /check_carico\.js/.test(bv)
    ? ok("il carico e' ISPEZIONATO dentro il build (check_carico.js agganciato a build_vercel.sh): " +
         "la difesa e' una misura sui byte, non un elenco di nomi che invecchia")
    : fail("check_carico.js manca o non e' richiamato da build_vercel.sh: senza di lui la sola " +
           "difesa sul perimetro e' un elenco di righe, e un file nuovo con dati veri salirebbe");

  righe.includes("data/")
    ? ok("data/ escluso anche in forma esplicita (non solo per assenza di permesso)")
    : fail("data/ non e' escluso esplicitamente: la difesa dipenderebbe dall'assenza di una riga");

  const vj = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
  const rw = (vj.rewrites || []).some(r => r.source === "/(.*)" && r.destination === "/api/gate");
  rw ? ok("vercel.json: ogni percorso passa da /api/gate (nessuna via laterale)")
     : fail("vercel.json non instrada tutto verso il gate");
  !fs.existsSync(path.join(ROOT, "public"))
    ? ok("nessuna cartella public/: l'HTML non e' servibile come statico")
    : fail("esiste public/: Vercel la servirebbe senza controllo del cookie");

  /* --- 10. LA WEB ROOT E' UN ELENCO CHIUSO (difetto misurato il 17/09) --- */
  /* Questo blocco esiste per un buco vero, trovato in produzione mentre si preparava il
     deploy da push: `/private/app.js` e `/private/cruscotto.html` rispondevano 200 SENZA
     cookie. Causa: `outputDirectory` non era dichiarato e il default di Vercel e' "public/
     se esiste, altrimenti LA RADICE" — quindi ogni file caricato veniva servito staticamente
     prima di eseguire il gate. Il commento in api/gate.js diceva "l'HTML sta FUORI dalla web
     root": era falso da sempre, e nessun test lo diceva perche' tutti provavano "/" e nessuno
     "/private/…". Non era una fuga di dati (il guscio ha DATA=null, /api/dati resta 401), ma
     era il codice del cruscotto leggibile da chiunque conoscesse il percorso.
     Le asserzioni sono sulla CONFIGURAZIONE, non sul sito vero, perche' devono fallire prima
     del deploy: verificarlo solo online significa scoprirlo quando e' gia' pubblico. */
  vj.outputDirectory
    ? ok(`vercel.json dichiara outputDirectory="${vj.outputDirectory}": la web root non e' la radice`)
    : fail("vercel.json non dichiara outputDirectory: il default e' la RADICE, quindi ogni file " +
        "caricato (private/app.js, src/, config/) e' servibile senza passare dal gate");

  if (vj.outputDirectory) {
    const wr = path.join(ROOT, vj.outputDirectory);
    if (!fs.existsSync(wr)) {
      fail(`la web root ${vj.outputDirectory}/ non esiste: il build non trovera' la directory di output`);
    } else {
      /* Un elenco chiuso ha senso solo se resta chiuso: qui si pretende di sapere
         esattamente cosa il mondo puo' leggere senza password. */
      const dentro = fs.readdirSync(wr).sort();
      const atteso = ["firma-simone.png", "firma-stefania.png", "logo-meduza.png", "logo-tuka.png", "robots.txt"];
      JSON.stringify(dentro) === JSON.stringify(atteso)
        ? ok(`web root ${vj.outputDirectory}/ = [${dentro.join(", ")}]: solo cio' che va letto senza password`)
        : fail(`web root ${vj.outputDirectory}/ contiene [${dentro.join(", ")}], atteso [${atteso.join(", ")}]: ` +
            "ogni file qui e' servito SENZA controllo del cookie");
    }
    /* `private/` dentro la web root sarebbe il difetto di prima, rifatto peggio. */
    !fs.existsSync(path.join(ROOT, vj.outputDirectory, "private"))
      ? ok("private/ non e' dentro la web root")
      : fail("private/ e' dentro la web root: guscio e app.js tornerebbero pubblici");
  }

  /* Il gate legge private/ con `fs`: se non e' in `includeFiles`, con la web root spostata
     la funzione non trova i file e il cruscotto risponde 503 a chi ha fatto login. */
  const inc = ((vj.functions || {})["api/gate.js"] || {}).includeFiles;
  inc && String(inc).includes("private")
    ? ok("api/gate.js dichiara includeFiles su private/: i file salgono nel bundle della funzione")
    : fail("api/gate.js non include private/ nel bundle: fuori dalla web root il gate non li " +
        "troverebbe piu' (ENOENT), e il cruscotto risponderebbe 503 dopo il login");

  /* --- 11. il deploy da push e il suo cancello --- */
  /* Riaccendere `git.deploymentEnabled` senza il controllo dentro il build e' il difetto
     che questa asserzione impedisce di reintrodurre: il push pubblica, i numeri restano
     vecchi, il cruscotto si rompe da solo davanti al cliente. */
  const gitOn = vj.git && vj.git.deploymentEnabled &&
    (vj.git.deploymentEnabled === true || vj.git.deploymentEnabled.main === true);
  const bc = String(vj.buildCommand || "");
  if (gitOn) {
    bc.includes("build_vercel")
      ? ok("deploy da push attivo su main E buildCommand = scripts/build_vercel.sh (cancello dentro)")
      : fail("il deploy da push e' attivo ma il buildCommand non lancia scripts/build_vercel.sh: " +
          "un push pubblicherebbe codice nuovo su numeri vecchi");
    const bvs = path.join(ROOT, "scripts", "build_vercel.sh");
    fs.existsSync(bvs) && fs.readFileSync(bvs, "utf8").includes("check_contratto.js")
      ? ok("scripts/build_vercel.sh esegue check_contratto.js: il build fallisce se i dati non combaciano")
      : fail("scripts/build_vercel.sh non esegue check_contratto.js: il build pubblicherebbe senza verificare");
  } else {
    ok("deploy da push non attivo: il cancello resta in scripts/pubblica.sh (rotta manuale)");
  }

  /* Il manifest del contratto e' TRACCIATO in git e viene rigenerato a ogni build: se non
     fosse deterministico, ogni build sporcherebbe l'albero e il diff che conta — quello
     della versione — annegherebbe nel rumore fra due macchine. */
  const C = require(path.join(ROOT, "config", "contratto.js"));
  const m1 = JSON.stringify(C.manifest());
  const m2 = JSON.stringify(C.manifest());
  m1 === m2 && !/inciso|generato|\d{4}-\d{2}-\d{2}T/.test(m1)
    ? ok("il manifest del contratto e' deterministico (nessun timestamp): il build non sporca git")
    : fail("il manifest del contratto contiene un valore che cambia a ogni chiamata: " +
        "ogni build renderebbe l'albero git sporco e nasconderebbe i diff veri");

  srv.close();
  console.log(bad ? "\nWEB FAIL" : `\nWEB OK — ${n} asserzioni`);
  process.exit(bad);
})().catch(e => { console.error("errore: " + e.stack); process.exit(1); });
