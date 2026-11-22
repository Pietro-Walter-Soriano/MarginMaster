#!/usr/bin/env node
/* MEDUZA · IL CANCELLO SI CHIUDE DAVVERO? Si asserisce il sintomo, eseguendolo (D-047).
 *
 *   node scripts/check_deploy.js
 *
 * ============================ PERCHE' ESISTE ============================
 * Dal 17/09 il deploy parte da un push su `main` e il controllo "i numeri nel database
 * vengono da questo codice?" gira DENTRO Vercel (`scripts/build_vercel.sh`). Quel controllo
 * e' l'unica cosa che separa "push" da "cruscotto rotto davanti al cliente".
 *
 * Un controllo del genere si verifica in un modo solo: FACENDOLO FALLIRE. Leggere lo script
 * e convincersi che sia giusto e' esattamente cio' che ci ha fatto vivere due giorni con un
 * `; CODE=$?` che, sotto `set -e`, non stampava mai il rimedio — codice che sembrava corretto
 * a chi lo aveva scritto. E la sua controprova non puo' essere "pubblico e vedo": un test che
 * per girare deve deployare in produzione non e' un test, e' una speranza con un log.
 *
 * Qui il build gira in una COPIA della directory, con un manifest e un contratto manomessi
 * ad arte, e si pretende:
 *   1. uscita != 0 quando i dati non combaciano  → Vercel non promuove, il sito resta quello
 *      di prima. E' la proprieta' su cui si regge tutta la pipeline.
 *   2. il messaggio col RIMEDIO nel log. Un cancello che si chiude in silenzio costa la
 *      mezz'ora che serve a ricostruire da soli una cosa che lo script sapeva gia'.
 *   3. uscita != 0 anche quando il database NON si puo' guardare. Un cancello che si apre
 *      perche' non riesce a vedere e' peggio di nessun cancello: "manca la variabile" e "i
 *      dati sono vecchi" diventerebbero lo stesso evento visibile.
 *   4. uscita 0 sul caso buono, altrimenti il punto 1 sarebbe soddisfatto da uno script che
 *      fallisce sempre — e nessuno pubblicherebbe piu' niente.
 *
 * Nessuna di queste prove tocca il database vero ne' la produzione: il caso "buono" e quello
 * "vecchio" si ottengono manomettendo il MANIFEST nella copia, che e' l'altro lato dello
 * stesso confronto.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = m => { n++; console.log("  ok   " + m); };
const fail = m => { n++; ko++; console.error("  FAIL " + m); };

/* Il database vero serve solo al caso 4 (quello che deve PASSARE). Se non c'e', quel caso
 * si dichiara saltato invece di essere finto verde: un test che si autoconferma quando non
 * ha gli strumenti e' il difetto che check_merceo.js documenta al punto 2. */
const env = k => {
  const f = path.join(ROOT, ".env.local");
  if (!fs.existsSync(f)) return null;
  const m = fs.readFileSync(f, "utf8").match(new RegExp("^" + k + "=(.+)$", "m"));
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : null;
};
const DB = process.env.DATABASE_URL || env("DATABASE_URL_UNPOOLED") || env("DATABASE_URL");

/* ------------------------------------------------------- la copia su cui si lavora */
/* Si copia il repo tracciato in una directory temporanea. E' esattamente cio' che un deploy
 * da push vedrebbe: niente data/, niente .env.local, niente tmp/ — la condizione reale, non
 * una piu' comoda. Se il test girasse nella directory vera, un suo fallimento lascerebbe il
 * manifest manomesso sul disco e il prossimo deploy pubblicherebbe quella manomissione. */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "mdz-deploy-"));
function pulisci() { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} }
process.on("exit", pulisci);

let seq = 0;
function prepara() {
  /* Una directory NUOVA per ogni caso: due casi che condividono l'albero significherebbero
     che la manomissione del caso 2 sopravvive nel caso 3, e un test che si contamina da solo
     da' verdi e rossi a caso. */
  const dir = path.join(TMP, "repo-" + (++seq));
  fs.mkdirSync(dir, { recursive: true });

  /* Si estrae l'INDEX, non `HEAD`. Differenza che conta: HEAD e' l'ultimo commit, quindi il
     test verificherebbe la pipeline PRECEDENTE e direbbe "file non trovato" per gli script
     appena scritti — un rosso che parla del test e non del codice. L'index e' cio' che sta
     per essere committato, cioe' cio' che il push pubblichera'. Restano fuori i file non
     tracciati, ed e' giusto: non salirebbero nemmeno in un deploy vero.

     UN COMANDO SOLO, E NIENTE `tar` (corretto il 17/09 sulla macchina VS Code).
     Prima erano tre passi — `git write-tree` + `git archive` + `tar -xf … -C <dir>` — e il
     terzo NON GIRA SU WINDOWS: `os.tmpdir()` restituisce `C:\Users\…`, e GNU tar legge quel
     `C:` come il nome di un host remoto, morendo con `tar: Cannot connect to C: resolve
     failed`. Il test non arrivava alla prima asserzione, cioe' il cancello del deploy non era
     verificabile da una delle due macchine che committano — e un test che gira solo dove
     l'ha scritto qualcuno e' un test che verra' ignorato dall'altra parte.
     `checkout-index` legge l'index DIRETTAMENTE, che e' quello che le righe qui sopra
     dichiarano di volere: spariscono il file .tar intermedio, il `write-tree` e la dipendenza
     da `tar`. Gli argomenti passano in array (`execFileSync`), quindi nessuna quotatura di
     percorsi con spazi. Il prefisso vuole lo slash finale e le barre in avanti: git le
     accetta su entrambi i sistemi, `\` no. */
  execFileSync("git", ["checkout-index", "-a", "--prefix=" + dir.replace(/\\/g, "/") + "/"],
    { cwd: ROOT, stdio: ["ignore", "ignore", "pipe"] });

  /* node_modules: il build fa `require("pg")`. Si collega, non si copia (300 MB).
     Il tipo "junction" e' obbligatorio, non un dettaglio: su Windows un symlink a una
     DIRECTORY richiede i privilegi di amministratore e qui fallisce con `EPERM`, mentre una
     junction non chiede niente. Su Linux e macOS il terzo argomento viene ignorato, quindi
     sul Pi non cambia nulla. */
  fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(dir, "node_modules"), "junction");
  return dir;
}

/* Esegue SOLO il controllo del carico nella copia: serve ai casi del blocco [4], dove il
 * punto e' cosa c'e' nell'albero, non se i dati combaciano. Girare tutto il build
 * costringerebbe ogni caso a passare anche dal database, e un test che ha bisogno di piu'
 * strumenti di quelli che sta provando salta quando uno manca. */
function carico(dir) {
  try {
    const out = execFileSync("node", ["scripts/check_carico.js", "--silenzio"], {
      cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120000,
    });
    return { code: 0, log: out };
  } catch (e) {
    return { code: e.status == null ? -1 : e.status,
      log: String(e.stdout || "") + String(e.stderr || "") };
  }
}

/* Esegue il build nella copia e restituisce codice di uscita + log unificato. */
function build(dir, extraEnv) {
  try {
    const out = execFileSync("bash", ["scripts/build_vercel.sh"], {
      cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
      env: Object.assign({}, process.env, { DATABASE_URL: DB || "" }, extraEnv || {}),
      timeout: 180000,
    });
    return { code: 0, log: out };
  } catch (e) {
    return { code: e.status == null ? -1 : e.status,
      log: String(e.stdout || "") + String(e.stderr || "") };
  }
}

console.log("\n[1] caso BUONO: manifest e payload allineati → il build deve passare");
if (!DB) {
  console.log("  ⚠ nessun DATABASE_URL: salto il caso buono (non lo dichiaro verde per finta)");
} else {
  const dir = prepara();
  const r = build(dir);
  r.code === 0
    ? ok("build uscita 0: un commit allineato ai dati pubblica")
    : fail("il build fallisce anche col contratto giusto (uscita " + r.code + "): " +
        "nessun commit potrebbe piu' pubblicare\n" + r.log.split("\n").slice(-12).join("\n"));
}

console.log("\n[2] caso ROTTO: payload calcolati da un altro codice → il build deve fermarsi");
if (!DB) {
  console.log("  ⚠ nessun DATABASE_URL: salto (il confronto ha bisogno di un database da guardare)");
} else {
  const dir = prepara();
  /* Si manomette il MANIFEST, non il database: e' l'altro lato dello stesso confronto e non
   * tocca dati veri. Effetto identico a "il codice e' avanzato, i payload sono di ieri",
   * che e' precisamente il difetto del 16/09. */
  const man = path.join(dir, "api", "_lib", "contratto.json");
  const m = JSON.parse(fs.readFileSync(man, "utf8"));
  m.versione = "000000000000";
  fs.writeFileSync(man, JSON.stringify(m, null, 2) + "\n");
  /* Il build rigenera il manifest dai sorgenti, quindi tornerebbe quello giusto: si sposta
   * la divergenza sul SORGENTE, che e' cio' che il contratto misura davvero. */
  fs.appendFileSync(path.join(dir, "scripts", "build_reale.js"),
    "\n/* riga aggiunta dal test: cambia l'hash del contratto (check_deploy.js) */\n");

  const r = build(dir);
  r.code !== 0
    ? ok("build uscita " + r.code + ": il deploy si ferma, la versione online resta intatta")
    : fail("IL CANCELLO NON SI CHIUDE: con i payload calcolati da un altro codice il build " +
        "esce 0, quindi un push pubblicherebbe codice nuovo su numeri vecchi");

  /* Il punto che il 17/09 era rotto: usciva 1 ma non diceva perche', perche' `set -e`\n     uccideva lo script prima dell'echo. */
  /^[\s\S]*STOP[\s\S]*$/.test(r.log) && /sync\.js/.test(r.log)
    ? ok("il log dice STOP e nomina il rimedio (node scripts/sync.js)")
    : fail("il build fallisce SENZA spiegare perche' ne' come rimediare: sotto `set -e` un " +
        "`cmd; CODE=$?` termina lo script prima dell'echo. Log finale:\n" +
        r.log.split("\n").slice(-8).join("\n"));
}

console.log("\n[3] caso CIECO: nessun database da guardare → il build deve fermarsi comunque");
{
  const dir = prepara();
  /* Si azzerano TUTTE le variabili da cui check_contratto.js potrebbe pescare una
   * connessione, e la copia non ha `.env.local` (non e' tracciato). MEDUZA_FORZA non e'
   * impostata: la scorciatoia esiste, ma deve essere una scelta dichiarata di chi pubblica,
   * non il comportamento di default. */
  const r = build(dir, { DATABASE_URL: "", POSTGRES_URL: "", DATABASE_URL_UNPOOLED: "",
    DATABASE_URL_LOCAL: "", MEDUZA_FORZA: "" });
  r.code !== 0
    ? ok("build uscita " + r.code + ": senza database non si pubblica (il cancello non si apre da solo)")
    : fail("il build passa senza poter verificare i dati: 'manca la variabile' e 'i dati sono " +
        "vecchi' diventano lo stesso evento, ed e' il buco che D-049 dichiara chiuso");
}

console.log("\n[4] cosa sale davvero sul server, e cosa il sito puo' servire senza password");
{
  const vj = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
  /* Difetto misurato in produzione il 17/09: senza `outputDirectory` la web root e' la
   * RADICE, e /private/app.js rispondeva 200 senza cookie. */
  const dir = prepara();
  const wr = path.join(dir, vj.outputDirectory || ".");
  const dentro = fs.existsSync(wr) ? fs.readdirSync(wr).sort() : [];
  /* Elenco chiuso, lo stesso di check_web.js: robots.txt, i loghi della pagina di login e le
     firme del responsabile HACCP (D-267, 18/11: le serve il gate dentro la scheda di tracciabilita').
     Un file in piu' qui deve far rumore. */
  const NOTI = ["firma-simone.png", "firma-stefania.png", "logo-meduza.png", "logo-tuka.png", "robots.txt"];
  JSON.stringify(dentro) === JSON.stringify(NOTI)
    ? ok("web root = [" + NOTI.join(", ") + "]: elenco chiuso di cio' che si legge senza password")
    : fail("la web root contiene [" + dentro.join(", ") + "]: " +
        "ogni file qui e' servito senza passare dal gate");

  /* LE RED LINE NON SI VERIFICANO SULL'ALBERO GIT (corretto il 17/09, resta valido).
     Una versione di questo blocco cercava DECISIONS.md, STATE.md e memory/ nella copia
     estratta da git e falliva: quei file SONO tracciati, e devono esserlo — sono la
     knowledge base della commessa, versionata di proposito. Cio' che li tiene fuori dal
     server non e' git. Un test che guarda l'albero git risponde alla domanda sbagliata, e il
     modo naturale di "farlo passare" sarebbe togliere quei file da git: si perderebbe la
     knowledge base per far tacere un test.

     E NON SI VERIFICANO PIU' LEGGENDO `.vercelignore` (secondo giro, 17/09). Quel file e'
     tornato una DENYLIST perche' l'allowlist impediva a chi lavora da VS Code di creare una
     cartella: `lib/util.js` non saliva e **non c'era nessun errore**, il codice nuovo
     semplicemente non arrivava in produzione. Con una denylist non si puo' piu' DEDURRE
     dall'elenco cosa sale — e non serve: la difesa e' diventata una MISURA,
     `scripts/check_carico.js`, che guarda i byte davvero presenti nell'albero di build.
     Qui si prova quella misura come si provano gli altri cancelli: facendola fallire. */
  {
    const dir2 = prepara();
    /* Caso buono: l'albero che un push pubblicherebbe (senza data/, senza .env.local). */
    const rr = carico(dir2);
    rr.code === 0
      ? ok("carico dell'albero tracciato: nessun dato del cliente, nessun segreto")
      : fail("il controllo del carico fallisce su un albero pulito: nessun push potrebbe " +
          "pubblicare\n" + rr.log.split("\n").slice(-12).join("\n"));

    /* Caso rotto 1: una fattura reale in una cartella NUOVA, che nessun elenco di nomi
       avrebbe previsto. E' precisamente il buco che l'allowlist chiudeva e la denylist no:
       se la misura non lo vede, il capovolgimento e' stato un errore. */
    const dir3 = prepara();
    fs.mkdirSync(path.join(dir3, "cartella-nuova"), { recursive: true });
    fs.writeFileSync(path.join(dir3, "cartella-nuova", "fattura.xml"),
      "<FatturaElettronica><P.IVA>08411150728</P.IVA></FatturaElettronica>\n");
    const r3 = carico(dir3);
    r3.code !== 0 && /fattura|cliente/i.test(r3.log)
      ? ok("una fattura .xml in una cartella MAI vista viene fermata (la misura non ha bisogno " +
          "di conoscere il nome della cartella)")
      : fail("un dato del cliente in una cartella nuova PASSA: la denylist non basta e la " +
          "misura non lo vede\n" + r3.log.split("\n").slice(-10).join("\n"));

    /* Caso rotto 2: un segreto nel CONTENUTO di un file dal nome innocentissimo. Nessuna
       regola sui percorsi lo prenderebbe: e' la ragione per cui si guarda dentro. */
    const dir4 = prepara();
    fs.writeFileSync(path.join(dir4, "src", "appunti.js"),
      "// const DB = \"postgresql://utente:passwordvera@ep-x.neon.tech/meduza\";\n");
    const r4 = carico(dir4);
    r4.code !== 0 && /password/i.test(r4.log)
      ? ok("un URL di database CON password dentro un .js dal nome innocuo viene fermato")
      : fail("un segreto nel contenuto passa: il controllo guarda solo i nomi dei file\n" +
          r4.log.split("\n").slice(-10).join("\n"));

    /* La knowledge base NON deve bloccare: se bloccasse, il rimedio naturale sarebbe
       de-trackarla, e si perderebbe per far tacere un controllo. Si pretende che sia
       DICHIARATA (nota nel log) e che il build passi comunque. */
    const dir5 = prepara();
    fs.writeFileSync(path.join(dir5, "DECISIONS.md"), "# D-001 finta\n");
    const r5 = carico(dir5);
    r5.code === 0 && /nota:/i.test(r5.log)
      ? ok("la knowledge base e' dichiarata come nota e NON blocca il deploy")
      : fail("DECISIONS.md fa fallire il carico: il rimedio naturale sarebbe de-trackarlo e " +
          "perdere la knowledge base\n" + r5.log.split("\n").slice(-8).join("\n"));

    /* Il build ha bisogno di questi per costruire il guscio. Con la denylist si verifica il
       contrario di prima: che le esclusioni non abbiano MANGIATO un sorgente necessario. */
    const servono = ["src", "config", "scripts", "api", "static/robots.txt", "package.json"];
    const assenti = servono.filter(s => !fs.existsSync(path.join(dir2, s)));
    assenti.length === 0
      ? ok("il buildCommand ha tutto cio' che gli serve: " + servono.join(", "))
      : fail("manca " + assenti.join(", ") + " nell'albero che sale: il build su Vercel non " +
          "potrebbe costruire il guscio");
  }

  /* La copia estratta da git non ha `.env.local` (non e' tracciato): questa e' la prova
     che i segreti non passano nemmeno per l'upload, indipendentemente da .vercelignore. */
  !fs.existsSync(path.join(dir, ".env.local"))
    ? ok(".env.local non e' tracciato in git: non esiste nemmeno nell'albero che sale")
    : fail(".env.local risulta tracciato in git: i segreti sarebbero nel repo");
}

console.log("");
if (ko) { console.error(`✗ DEPLOY KO — ${ko} asserzioni fallite su ${n}`); process.exit(1); }
console.log(`DEPLOY OK — ${n} asserzioni (cancello provato facendolo fallire, non leggendolo)`);
