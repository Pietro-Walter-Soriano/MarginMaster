# MEDUZA · PERCHE' `vercel.json` E' SCRITTO COSI'

`vercel.json` non puo' contenere commenti. Non e' solo che JSON non li prevede:
Vercel valida il file con uno **schema chiuso** e RIFIUTA le chiavi che non conosce.
Misurato il 17/09: una chiave `"//includeFiles"` usata come commento ha fatto
fallire il build in 3 secondi con

    Error: Invalid vercel.json - `functions['api/gate.js']` should NOT have
    additional property `//includeFiles`. Please remove it.

Quindi le motivazioni stanno qui. Se cambi `vercel.json`, cambia anche questo file:
un file di configurazione le cui ragioni sono andate perdute e' un file che nessuno
osa toccare piu'.

---

## `outputDirectory: "static"` — questa riga E' LA DIFESA, non un dettaglio di build

Prima non c'era, e il default di Vercel e' **"`public/` se esiste, altrimenti la
RADICE"**. Non esistendo `public/`, la web root era la radice del repo: ogni file
caricato veniva servito come statico **prima** di eseguire qualunque funzione.

Misurato in produzione il 17/09, senza cookie:

    /private/app.js          -> 200   (il bundle delle viste, in chiaro)
    /private/cruscotto.html  -> 200   (il guscio)
    /api/dati                -> 401
    /src/app.js              -> 401

Il commento in `api/gate.js` diceva *"l'HTML sta in `private/`, FUORI dalla web
root"*: era **falso da sempre**, e nessun test lo diceva perche' tutti provavano
`/` e nessuno `/private/...`. La lezione non e' "manca un test": e' che una difesa
basata su una convinzione sulla piattaforma va **misurata**, non dedotta.

Non era una fuga di dati — il guscio ha `DATA=null` e i numeri arrivano da
`/api/dati`, che era e resta 401 — ma era il codice del cruscotto leggibile da
chiunque conoscesse il percorso.

Ora la web root e' `static/`, che contiene **solo `robots.txt`**: un elenco chiuso e
verificabile di cio' che si legge senza password. `check_web.js` e `check_deploy.js`
falliscono se quella cartella cresce.

Perche' andava chiuso *prima* di collegare GitHub: il build su Vercel ha bisogno di
`src/`, `config/` e `scripts/` nell'upload. Con la radice come web root sarebbero
diventati pubblici anche loro.

## `buildCommand: "bash scripts/build_vercel.sh"` — il cancello dentro la pipeline

Il controllo *"i numeri nel database sono stati calcolati con questo stesso codice?"*
viveva solo in `scripts/pubblica.sh`, cioe' solo sul Pi. Collegare GitHub senza
spostarlo avrebbe riprodotto il difetto del 16/09 in forma automatica e piu'
frequente: un push pubblica il codice nuovo, i numeri restano vecchi.

Esiste una rete di sicurezza (`api/dati.js` risponde 409 invece di servire dati
disallineati), ma una rete di sicurezza produce un cruscotto **rotto**, non un
cruscotto giusto. Se scatta mentre il cliente guarda lo schermo e' peggio del
deploy manuale che stiamo sostituendo.

Un `exit 1` nel build non lascia il sito a meta': **Vercel non promuove un deploy
il cui build e' fallito**, quindi la versione precedente resta online intatta e
servita. Lo stato peggiore raggiungibile diventa "il sito e' quello di ieri e il
push non e' salito" — che si ripara con un sync. Senza il cancello lo stato
peggiore e' "il sito e' quello di oggi e i numeri sono quelli di ieri", che non si
ripara **perche' nessuno se ne accorge**.

## `git.deploymentEnabled: { main: true }` — D-032 e' decaduta

D-032 vietava il deploy automatico da push. La sua premessa era che l'artefatto
contenesse le fatture del cliente cotte dentro l'HTML (21 MB): allora un push era
un modo di pubblicare dati per distrazione. Da D-035 l'artefatto e' un guscio da
30 KB con `DATA=null` e i dati stanno nel database — la premessa non esiste piu'.

Il rischio residuo era il disallineamento codice/dati, coperto dal `buildCommand`.
Non si riaccende il push cieco: si riaccende il push **con il cancello dentro**.
`main` e' l'unico ramo che pubblica; qualunque altro ramo non tocca la produzione.

## `functions["api/gate.js"].includeFiles: "private/**"`

Necessario da quando `outputDirectory` non e' piu' la radice. `private/` non e' un
asset servito ne' un `require`, quindi il tracer di Vercel non lo vedrebbe e la
funzione troverebbe `ENOENT` dove prima trovava i file per il solo fatto che erano
statici — cioe' 503 dopo un login riuscito. Il gate li legge con `fs`: devono salire
nel **bundle della funzione**, non nella web root.

## `rewrites` — l'ordine conta

`/api/*` resta se stesso, tutto il resto finisce in `/api/gate`. Cosi' non esiste un
percorso verso il cruscotto che non passi dal controllo del cookie. Con
`outputDirectory: "static"`, `robots.txt` e' l'unica cosa che vince su questa regola,
ed e' voluto.

---

## Cose imparate a caro prezzo, da non riscoprire

- **`.vercelignore` e' un'ALLOWLIST** (`/*` in testa, poi `!permesso`). Una denylist
  e' corretta solo finche' qualcuno ricorda di aggiungere la riga per il file nuovo;
  con due macchine che committano, quel "finche'" e' breve. Le ragioni stanno nei
  commenti di `.vercelignore`, che invece li supporta.
- **`node cmd; CODE=$?` sotto `set -e` non fa quello che sembra**: lo script muore
  sull'uscita != 0 prima della riga dopo. Il cancello si chiudeva (uscita 1, nessun
  deploy) ma il messaggio col rimedio non veniva **mai** stampato. Si scrive
  `CODE=0; node cmd || CODE=$?`. Corretto sia in `build_vercel.sh` sia in
  `pubblica.sh`.
- **`git` non esiste nel build di Vercel**: i sorgenti arrivano senza `.git`. Un
  `git diff` nel build fallisce sempre e con `set -e` blocca ogni deploy, anche
  corretto — e un cancello che blocca sempre viene disattivato da qualcuno. Il
  manifest si confronta per **byte**.
- **Il manifest del contratto non contiene timestamp**: e' una funzione pura dei
  sorgenti. Altrimenti ogni build riscriverebbe un file tracciato in git, l'albero
  sarebbe sporco a ogni esecuzione, e il diff che conta — quello della versione —
  annegherebbe nel rumore fra due macchine.
- **L'alias SSH nel remote blocca `vercel git connect`**: con
  `git@github-meduza:...` la CLI risponde *"Failed to parse Git repo data"*. La
  chiave dedicata si tiene in `core.sshCommand` (locale al repo) e il remote usa
  l'URL standard `git@github.com:...`.
- **Il cancello si prova facendolo fallire**, non leggendolo: `scripts/check_deploy.js`
  esegue il build in una copia del repo con dati disallineati, con il database
  irraggiungibile, e sul caso buono. Un test che per girare deve deployare in
  produzione non e' un test.
