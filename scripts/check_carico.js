#!/usr/bin/env node
/* MEDUZA · COSA C'E' DAVVERO DENTRO IL CARICO CHE STA DIVENTANDO UN SITO.
 *
 *   node scripts/check_carico.js            ispeziona l'albero e stampa l'inventario
 *   node scripts/check_carico.js --silenzio  solo i problemi (usato dal build)
 *
 * ============================ PERCHE' ESISTE ============================
 * Fino al 17/09 la difesa era `.vercelignore` scritto come ALLOWLIST: sale solo cio' che
 * e' elencato. Difesa forte contro il file nuovo che nessuno ha previsto, ma con un costo
 * che si e' visto subito: **nessuno puo' creare una cartella** senza modificare un file di
 * configurazione della piattaforma. Con due macchine che scrivono codice, quel costo lo
 * paga sempre chi non ha il Pi sotto mano, e il sintomo e' il peggiore possibile: il codice
 * nuovo non arriva in produzione **senza un errore**, perche' non salire non e' un errore.
 *
 * Il capovolgimento e' possibile perche' la domanda giusta non e' "quali NOMI sono
 * ammessi" ma "questo carico contiene dati del cliente o segreti?". La prima si risponde
 * con un elenco che invecchia; la seconda si risponde GUARDANDO, e non invecchia.
 *
 * ============================ COSA E' STOP E COSA E' NOTA ============================
 * STOP (exit 1) = red line di AGENTS.md, cioe' roba del CLIENTE o che apre una porta:
 *   `data/`, qualunque `.xml`/`.p7m` (fatture elettroniche), `.env` con valori, URL di
 *   database con password dentro, hash del gate, la P.IVA del cliente, file enormi
 *   (un mastrino o un dump che finisce nel repo pesa, il codice no).
 * NOTA = knowledge base di commessa (`DECISIONS.md`, `STATE.md`, `memory/`…): documenti
 *   nostri, non del cliente, e comunque NON servibili perche' la web root e' `static/`.
 *   Non blocca: bloccare su questi insegnerebbe a de-trackarli per far tacere il controllo,
 *   e perderemmo la knowledge base per far contento un test (errore gia' evitato in
 *   check_deploy.js il 17/09).
 *
 * ============================ PERCHE' NON BASTA `.vercelignore` ============================
 * `.vercelignore` e' una **dichiarazione di intenti**: dice cosa la CLI non deve caricare.
 * Questo file e' una **misura**: guarda i byte che sono effettivamente arrivati nella
 * macchina di build, qualunque strada abbiano preso (CLI dal Pi, push da GitHub, un default
 * della piattaforma che cambia domani senza dirlo). E' la stessa lezione del 17/09: la web
 * root era la radice perche' nessuno aveva MISURATO cosa fosse servibile.
 *
 * Solo `node`, nessun binario di sistema: gira dentro l'immagine di build di Vercel, dove
 * `git`, `diff` e `cmp` non esistono (trappola pagata due volte lo stesso giorno).
 */
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const SILENZIO = process.argv.includes("--silenzio");

/* Non si scende qui: non fanno parte del carico applicativo e camminarli costerebbe minuti.
 * `.vercel` e `.git` sono metadati; `node_modules` e' dipendenza dichiarata in package.json. */
const NON_SCENDERE = new Set(["node_modules", ".git", ".vercel", ".next"]);

/* ── red line: roba del cliente o che apre una porta ─────────────────────────── */
const STOP_PERCORSO = [
  { re: /^data\//i,                    perche: "cartella dei dati reali del cliente (AGENTS.md)" },
  { re: /\.(xml|p7m)$/i,               perche: "fattura elettronica / firma: dato del cliente" },
  { re: /^\.env$|^\.env\.(?!example)/i, perche: "file di ambiente con valori reali" },
  { re: /(^|\/)segreti(\/|$)/i,        perche: "credenziali" },
  { re: /\.(pem|key|p12|pfx)$/i,       perche: "chiave privata" },
  { re: /^data\/reale\//i,             perche: "cache di classificazione con dati reali" },
];

/* Nel CONTENUTO. Cercato solo nei file di testo di dimensione ragionevole: un binario non
 * si legge come stringa e un file da 20 MB non si scandisce a ogni build. */
const STOP_CONTENUTO = [
  { re: /postgres(ql)?:\/\/[^\s"']*:[^\s"'@]+@/i, perche: "URL di database CON password" },
  { re: /\bscrypt\$[A-Za-z0-9+/=$]{20,}/,          perche: "hash della password del gate" },
  /* SOLO `"aruba"`, NON `"fattura"` (rettifica: era un falso rosso su config/conti.json).
   * `"fonte": "fattura"` e' un VALORE LEGITTIMO di quel config: descrive da dove arriva un
   * conto (fattura elettronica vs mastrino), e ce ne sono 17. `"fonte":"aruba"` invece lo
   * scrive solo `build_reale.js` nel `meta` di un payload vero: e' un marcatore, non una
   * parola di vocabolario. `build_vercel.sh` tiene la forma larga perche' la applica al SOLO
   * `private/cruscotto.html`, dove quella stringa non puo' voler dire altro. */
  { re: /"fonte"\s*:\s*"aruba"/,                   perche: "payload di fatture reali" },
];

/* ── I FILE CHE PARLANO DEI SEGRETI PER MESTIERE ──────────────────────────────
 * Prima versione di questo script: 5 rossi su file NOSTRI e corretti. `web_guscio.js`
 * contiene `"fonte":"aruba"` perche' e' il pattern che LUI cerca nel guscio; `check_deploy.js`
 * contiene un URL con password perche' e' il finto segreto con cui prova questo controllo;
 * questo file contiene tutte le regole. Un controllo che accusa la propria implementazione e'
 * inutilizzabile: la reazione naturale e' indebolire le regole finche' tace, e a quel punto
 * non protegge piu' niente (stessa dinamica di D-042).
 * L'esenzione vale SOLO per le regole di CONTENUTO e SOLO per questi tre nomi, scritti a mano
 * uno per uno. Le regole sui PERCORSI e sulla dimensione valgono anche qui: nessun file e'
 * esente dall'essere una fattura.
 * Che l'esenzione non sia un buco lo prova `check_deploy.js`, che inietta il segreto in
 * `src/appunti.js` — un file NON esente — e pretende che venga fermato. */
const META = new Set([
  "scripts/check_carico.js",   /* definisce le regole */
  "scripts/check_deploy.js",   /* prova queste regole con segreti finti */
  "scripts/web_guscio.js",     /* cerca payload reali nel guscio: contiene il pattern */
]);

/* LA P.IVA DEL CLIENTE NON E' UNA RED LINE (rettifica: era uno dei 5 falsi rossi).
 * `IT08411150728` sta in `sync.js`, `riclassifica.js`, `src/centro.js` **di proposito**: e' il
 * perimetro del tenant, cioe' codice. Ed e' un dato di registro pubblico, non un segreto: il
 * danno di pubblicarla e' zero, il danno di bloccare ogni deploy per averla e' fermare il
 * lavoro. Resta come NOTA nei file dove non ce l'aspettiamo — in un `.json` grosso vicino a
 * migliaia di importi vuol dire "qui c'e' un mastrino", e in quel caso e' la dimensione o il
 * percorso a fermare il deploy, non lei. */
const NOTA_CONTENUTO = [
  { re: /\bIT?08411150728\b/, perche: "P.IVA del cliente (perimetro del tenant: atteso nel codice)" },
];

/* La knowledge base: si dichiara, non si blocca. */
const NOTA_PERCORSO = [
  /^DECISIONS\.md$/, /^STATE\.md$/, /^USER\.md$/, /^IDENTITY\.md$/,
  /^memory\//, /^research\//, /^AGENTS\.md$/,
];

const LIMITE_BYTE = 3 * 1024 * 1024;   /* 3 MB: nessun sorgente li raggiunge; un dump si' */
const LEGGIBILE = /\.(js|mjs|cjs|json|md|html|css|txt|sh|sql|yml|yaml|ts|svg)$/i;

const stop = [];
const note = [];
const cartelle = new Map();   /* top-level -> conteggio file */
let totFile = 0, totByte = 0;

function cammina(dir, rel) {
  let voci;
  try { voci = fs.readdirSync(dir, { withFileTypes: true }); }
  catch { return; }
  for (const v of voci) {
    if (NON_SCENDERE.has(v.name)) continue;
    const r = rel ? `${rel}/${v.name}` : v.name;
    if (v.isDirectory()) { cammina(path.join(dir, v.name), r); continue; }
    if (!v.isFile()) continue;

    totFile++;
    const p = path.join(dir, v.name);
    let dim = 0;
    try { dim = fs.statSync(p).size; } catch { /* sparito sotto i piedi: non e' un problema */ }
    totByte += dim;
    const top = r.includes("/") ? r.split("/")[0] + "/" : "(radice)";
    cartelle.set(top, (cartelle.get(top) || 0) + 1);

    for (const s of STOP_PERCORSO) {
      if (s.re.test(r)) stop.push(`${r} — ${s.perche}`);
    }
    if (dim > LIMITE_BYTE) {
      stop.push(`${r} — ${(dim / 1048576).toFixed(1)} MB: oltre il limite di 3 MB, ` +
        `nessun sorgente pesa tanto (dato o dump finito nel repo?)`);
    }
    if (NOTA_PERCORSO.some((re) => re.test(r))) note.push(r);

    /* Il contenuto si guarda solo dove ha senso guardarlo. `private/` e' generato dal build
     * e ha i suoi tre controlli in build_vercel.sh; qui si cerca il segreto committato. */
    if (dim && dim <= LIMITE_BYTE && LEGGIBILE.test(r)) {
      let t = "";
      try { t = fs.readFileSync(p, "utf8"); } catch { continue; }
      /* SUI FILE DELLA KNOWLEDGE BASE IL CONTENUTO NON SI GIUDICA (rettifica: 3 falsi rossi
       * su memory/*.md). Quei diari documentano gli incidenti, e documentare un incidente
       * vuol dire CITARE la stringa che l'ha causato: un hash, un marcatore di payload, il
       * testo di un errore. E' il loro mestiere. Inoltre non raggiungono il server
       * (`.vercelignore` + web root `static/`), quindi bloccare il deploy per una citazione
       * dentro un diario significherebbe fermare il lavoro per un rischio che non esiste — e
       * il rimedio naturale sarebbe smettere di scrivere i diari.
       * Le regole sui PERCORSI restano attive anche qui: un `.xml` dentro `memory/` e' una
       * fattura, non un appunto. */
      const isKb = NOTA_PERCORSO.some((re) => re.test(r));
      if (!META.has(r) && !isKb) {
        for (const s of STOP_CONTENUTO) {
          /* `.env.example` contiene i NOMI delle variabili, per contratto senza valori:
           * un match qui sarebbe un valore vero committato per sbaglio, quindi non si salta. */
          if (s.re.test(t)) stop.push(`${r} — ${s.perche} nel contenuto`);
        }
        for (const s of NOTA_CONTENUTO) {
          if (s.re.test(t)) note.push(`${r} (${s.perche})`);
        }
      }
    }
  }
}

cammina(ROOT, "");

if (!SILENZIO) {
  console.log(`\n  carico: ${totFile} file · ${(totByte / 1048576).toFixed(1)} MB`);
  const ord = [...cartelle.entries()].sort((a, b) => b[1] - a[1]);
  for (const [c, n] of ord) console.log(`    ${String(n).padStart(5)}  ${c}`);
}

if (note.length) {
  console.log(`\n  nota: ${note.length} file di knowledge base nel carico ` +
    `(non servibili: la web root e' static/). Es.: ${note.slice(0, 3).join(", ")}`);
}

if (stop.length) {
  console.error("\n  ✖ STOP: nel carico c'e' roba che non deve uscire dal Pi:");
  for (const s of [...new Set(stop)].slice(0, 25)) console.error(`     · ${s}`);
  if (stop.length > 25) console.error(`     · … e altri ${stop.length - 25}`);
  console.error("\n  Il deploy si ferma qui e la versione online resta quella di prima.");
  console.error("  Rimedio: togli il file dal commit (o aggiungilo a .gitignore/.vercelignore).");
  process.exit(1);
}

console.log(`\n  ✓ CARICO PULITO — nessun dato del cliente, nessun segreto, ` +
  `${totFile} file ispezionati`);
