#!/usr/bin/env node
/* MEDUZA · costruisce il GUSCIO del cruscotto: la pagina senza dati (D-035).
 *
 *   node scripts/web_guscio.js
 *
 * Produce due file in `private/`:
 *   cruscotto.html  — HTML + CSS + boot.js, DATA=null, ~40 KB
 *   app.js          — le viste, ~180 KB
 *
 * ============================ PERCHE' DUE FILE E NON UNO ============================
 * `app.js` separato non e' eleganza: e' cio' che permette a `boot.js` di caricarlo DOPO
 * la fetch dei dati. L'app legge `DATA` alla prima riga; se stesse inline partirebbe
 * prima che i dati esistano.
 *
 * ============================ COSA CAMBIA RISPETTO A PRIMA ============================
 * `web_build.js` copiava un HTML da 4 MB con le fatture del cliente dentro, e per questo
 * doveva gitignorarlo, togliersi dall'indice, controllare le P.IVA e stare sotto i 4,4 MB.
 * Qui non c'e' un solo numero del cliente: il guscio e' CODICE. Quindi puo' stare in git,
 * puo' essere deployato da un push, e il limite serverless non lo riguarda.
 * Il controllo si CAPOVOLGE: prima si verificava che i dati veri non uscissero, ora si
 * verifica che NON CI SIANO DATI AFFATTO. Se un numero del cliente comparisse qui,
 * finirebbe in git al primo commit — quindi il controllo e' una guardia, non una formalita'.
 */
const fs = require("fs");
const path = require("path");
const { appJs } = require("./bundle.js");

const ROOT = path.join(__dirname, "..");
const CONTRATTO = require(path.join(ROOT, "config", "contratto.js"));
const morte = m => { console.error("\n✗ " + m + "\n"); process.exit(1); };
const kb = n => (n / 1024).toFixed(0) + " KB";

const tpl = fs.readFileSync(path.join(ROOT, "src", "cruscotto.html"), "utf8");
for (const ph of ["/*__DATA__*/null", "/*__BOOT__*/", "/*__APP__*/"])
  if (!tpl.includes(ph)) morte(`placeholder ${ph} assente in src/cruscotto.html`);

const boot = fs.readFileSync(path.join(ROOT, "src", "boot.js"), "utf8");
const app = appJs(ROOT);

/* Il guscio tiene DATA=null (lo riempie boot.js) e NON incorpora l'app: al suo posto
   resta un commento, cosi' chi apre il file capisce dove e' finita invece di cercare
   un bug. */
const html = tpl
  .replace("/*__BOOT__*/", boot)
  .replace("/*__APP__*/", "/* L'app arriva da /app.js, caricata da boot.js DOPO i dati (D-035). */");

/* --------------------------------------------------- il guscio non ha dati dentro */
/* Tre prove, perche' una sola si aggira per caso.
 * 1. P.IVA a 11 cifre: la forma con cui un fornitore reale compare in un payload.
 * 2. il marcatore `"fonte":"aruba"`, che dichiara un payload reale.
 * 3. la dimensione: il guscio e' codice, quindi sta in poche decine di KB. Se un giorno
 *    qualcuno reintroducesse i dati inline, la prima cosa che cambia e' il peso — e un
 *    tetto basso lo intercetta anche se le altre due prove non agganciano. */
const pive = [...html.matchAll(/\b(\d{11})\b/g)].map(m => m[1]);
if (pive.length) morte(`il guscio contiene ${pive.length} sequenze di 11 cifre (${pive.slice(0, 3).join(", ")}): ` +
  `sembrano P.IVA. Il guscio va in git: non puo' contenere dati del cliente.`);
if (/"fonte"\s*:\s*"aruba"/.test(html))
  morte("il guscio dichiara meta.fonte=aruba: contiene un payload reale, non deve.");
const TETTO = 300 * 1024;
if (html.length > TETTO)
  morte(`il guscio pesa ${kb(html.length)}, oltre il tetto di ${kb(TETTO)}. ` +
    `Un guscio grosso significa dati tornati dentro l'HTML: verifica prima di alzare il tetto.`);

const DIR = path.join(ROOT, "private");
fs.mkdirSync(DIR, { recursive: true });
fs.writeFileSync(path.join(DIR, "cruscotto.html"), html, { mode: 0o644 });
fs.writeFileSync(path.join(DIR, "app.js"), app, { mode: 0o644 });

/* ------------------------------------------- il manifest del contratto (D-049) */
/* In produzione non esiste `scripts/`: la funzione serverless non puo' ricalcolare
 * l'hash del sorgente che ha costruito il payload. Quindi la versione si INCIDE qui,
 * nello stesso gesto che produce il codice di cui dichiara la versione — non in un
 * passo separato che qualcuno dimentichera'.
 * Il file e' TRACCIATO in git (a differenza di private/app.js): non contiene un byte
 * del cliente, ed e' cio' che tiene in piedi il controllo il giorno in cui il deploy
 * tornera' a partire da un push (D-032). Se il diff lo mostra cambiato, le metriche
 * sono cambiate: quel commit richiede ANCHE un sync. */
const MAN = path.join(ROOT, "api", "_lib", "contratto.json");
fs.writeFileSync(MAN, JSON.stringify(CONTRATTO.manifest(), null, 2) + "\n", { mode: 0o644 });

console.log(`\n✓ private/cruscotto.html — ${kb(html.length)} (guscio, zero dati)`);
console.log(`✓ private/app.js        — ${kb(app.length)} (viste)`);
console.log(`✓ api/_lib/contratto.json — contratto ${CONTRATTO.versione()} · finestre ${CONTRATTO.FINESTRE.join(",")}`);
console.log(`  i dati arrivano da GET /api/dati?finestra=tutto (default), letti da payload_cache`);
console.log(`  aggiornarli: node scripts/sync.js   (nessun deploy, nessun push)\n`);
