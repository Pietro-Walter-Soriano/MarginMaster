#!/usr/bin/env bash
# MEDUZA · IL BUILD CHE GIRA SU VERCEL, cioe' il cancello spostato dentro la pipeline.
#
# Lo lancia `buildCommand` in vercel.json a ogni push su `main`. Fa tre cose, e le ultime
# due sono l'unica ragione per cui questo file esiste:
#
#   1. costruisce il guscio (private/cruscotto.html + private/app.js + il manifest)
#   2. ISPEZIONA il carico: dati del cliente o segreti dentro? (check_carico.js)
#   3. PRETENDE che i payload nel database siano stati calcolati da QUESTO codice
#
# ============================ PERCHE' IL CONTROLLO DEVE STARE QUI ============================
# Finora viveva in `scripts/pubblica.sh`, cioe' solo sul Pi. Fintanto che il deploy partiva
# a mano dal Pi, era sufficiente. Collegare GitHub senza spostarlo avrebbe prodotto
# esattamente il difetto del 16/09, ma automatico e piu' frequente: un push pubblica il
# codice nuovo, i numeri nel database restano vecchi, e il cruscotto si rompe da solo.
# C'e' la rete di sicurezza (api/dati.js risponde 409 invece di servire dati sbagliati),
# ma una rete di sicurezza produce un cruscotto ROTTO, non un cruscotto giusto: se scatta
# mentre il cliente guarda lo schermo, e' peggio del deploy manuale che stiamo sostituendo.
#
# ============================ PERCHE' FALLIRE E' LA COSA GIUSTA ============================
# Un `exit 1` qui non lascia il sito a meta': Vercel non promuove un deploy il cui build e'
# fallito, quindi la versione precedente resta online INTATTA e servita. Lo stato peggiore
# raggiungibile e' "il sito e' quello di ieri e il push non e' salito", che si ripara con un
# sync e un redeploy. Senza questo file lo stato peggiore e' "il sito e' quello di oggi e i
# numeri sono quelli di ieri", che non si ripara perche' nessuno se ne accorge.
#
# ============================ PERCHE' NON SI SALTA MAI IN SILENZIO ============================
# `check_contratto.js` esce 1 anche quando NON TROVA il database, e qui non lo si aggira:
# un cancello che si apre da solo perche' non riesce a guardare e' peggio di nessun cancello,
# perche' "manca la variabile" e "i dati sono vecchi" diventano lo stesso evento visibile.
# Serve DATABASE_URL fra le Environment Variables del progetto (Production), che c'e' gia'
# perche' e' la stessa che usa `api/dati.js` per servire i payload. Se un giorno sparisce,
# il build fallisce dicendolo — non pubblica sperando.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

# Il manifest committato si legge ADESSO, prima che `web_guscio.js` lo riscriva. Se lo si
# leggesse dopo, il confronto del passo 2 sarebbe fra il file appena generato e se stesso:
# sempre verde, cioe' un controllo che non controlla niente.
MANIFEST_COMMITTATO="$(cat api/_lib/contratto.json 2>/dev/null || echo MANCANTE)"

echo "== 1/5 guscio + app + manifest del contratto"
node scripts/web_guscio.js

# La web root e' `static/` (outputDirectory in vercel.json): se sparisce, Vercel non trova
# la directory di output e il messaggio parla di build config, non di questo file. Meglio
# dirlo qui con il nome del problema.
[ -f static/robots.txt ] || { echo "STOP: manca static/robots.txt, cioe' la web root dichiarata in vercel.json"; exit 1; }

# Il guscio va in git: un numero del cliente qui dentro sarebbe pubblicato al primo commit.
# `web_guscio.js` lo verifica gia' con tre prove e muore da solo; questa e' la quarta, e sta
# qui perche' il build e' l'ultimo posto che tocca il file prima che diventi un sito.
if grep -qE '"fonte":"(aruba|fattura)"' private/cruscotto.html; then
  echo "STOP: il guscio contiene un payload reale, non deve"; exit 1
fi
if grep -qE '\b[0-9]{11}\b' private/cruscotto.html; then
  echo "STOP: il guscio contiene sequenze di 11 cifre (P.IVA?)"; exit 1
fi

echo "== 2/5 cosa c'e' dentro il carico che sta diventando un sito"
# QUESTO CONTROLLO E' IL PREZZO DELLA LIBERTA' DI CREARE CARTELLE (18/09... in realta' 17/09).
# Prima `.vercelignore` era un'allowlist: salivano solo le cartelle elencate, quindi creare
# `lib/` significava modificare la configurazione della piattaforma. Il difetto non era la
# scomodita', era il SINTOMO: un file fuori allowlist non sale e **non produce nessun errore**
# — il codice nuovo semplicemente non arriva in produzione, e chi sviluppa da VS Code cerca il
# guasto nel proprio codice. Una difesa che blocca il lavoro quotidiano viene aggirata, e una
# difesa aggirata non difende.
# Il capovolgimento e' possibile perche' la domanda giusta non e' "quale nome e' ammesso" (un
# elenco che invecchia e pretende di indovinare il futuro) ma "questo carico contiene roba del
# cliente?" — e a quella si risponde GUARDANDO i byte arrivati, qualunque strada abbiano preso.
# Vale anche per un default della piattaforma che cambia domani senza dirlo: e' la lezione
# della web root, dedotta dalla configurazione e falsa nei fatti.
# NON `--silenzio`: l'inventario si STAMPA nel log del build, ed e' la parte piu' utile.
# Da quando le cartelle nuove salgono da sole, l'unico modo di sapere cosa e' arrivato dentro
# Vercel e' che Vercel lo dica. Cosi' "il mio codice nuovo non c'e'" si risponde leggendo il
# log invece di indovinare: se `lib/` non e' nell'elenco, non e' salita, e si sa subito.
CARICO=0
node scripts/check_carico.js || CARICO=$?
if [ "$CARICO" -ne 0 ]; then
  echo
  echo "STOP: il carico di questo deploy contiene dati del cliente o segreti (vedi sopra)."
  echo "      Il deploy si ferma QUI e la versione online resta quella di prima, intatta."
  echo "      Rimedio: togli quei file dal commit, o aggiungili a .gitignore/.vercelignore."
  exit 1
fi

echo "== 3/5 il manifest deployato deve descrivere il codice che sta salendo"
[ -f api/_lib/contratto.json ] || { echo "STOP: manca api/_lib/contratto.json (web_guscio.js non l'ha scritto)"; exit 1; }
# Il manifest e' tracciato in git ED e' rigenerato qui sopra da `web_guscio.js`: se il file
# committato non coincide con quello appena generato dai sorgenti, qualcuno ha committato un
# manifest che descrive un codice diverso da quello dello stesso commit. Sarebbe il controllo
# di versione che mente, cioe' D-049 riaperta dall'interno.
#
# IL CONFRONTO NON USA `git diff` (corretto il 17/09). Vercel checka i sorgenti SENZA `.git`,
# quindi in build `git diff` fallisce con l'help del comando e `set -e` fermava il deploy su
# ogni commit, anche corretto: un cancello che blocca sempre viene disattivato da qualcuno,
# e allora non protegge piu' niente. Si confrontano i BYTE, che e' cio' che si voleva dire.
# Funziona perche' da oggi il manifest e' una funzione pura dei sorgenti (nessun timestamp).
PRIMA="$MANIFEST_COMMITTATO"
if [ "$PRIMA" = "MANCANTE" ]; then
  echo "STOP: api/_lib/contratto.json non era nel commit: il manifest non e' tracciato,"
  echo "      quindi il controllo di versione non puo' essere verificato dal diff."
  exit 1
fi
node -e 'const C=require("./config/contratto.js");process.stdout.write(JSON.stringify(C.manifest(),null,2)+"\n")' > /tmp/mdz-manifest-atteso.json
printf '%s\n' "$PRIMA" > /tmp/mdz-manifest-committato.json

# IL CONFRONTO SI FA CON NODE, NON CON `diff` (corretto il 17/09, secondo giro).
# `diff` NON ESISTE nell'immagine di build di Vercel: la riga precedente moriva con
#   scripts/build_vercel.sh: line 84: diff: command not found
# e siccome un comando inesistente esce 127, cioe' != 0, il ramo di errore scattava sempre.
# Risultato peggiore del guasto in se': il log accusava il manifest ("non combacia con i
# sorgenti") mentre il manifest era corretto, e il rimedio suggerito - rigenerarlo - non
# poteva funzionare. Un cancello che si chiude dando la colpa alla cosa sbagliata manda a
# cercare per ore nel posto sbagliato: e' lo stesso difetto di D-042.
# Regola che ne esce: in questo file si usano solo `bash` e `node`, i due soli interpreti di
# cui l'immagine di build garantisce l'esistenza. Non `diff`, non `cmp`, non `git`.
UGUALI=0
node -e '
  const fs = require("fs");
  const a = fs.readFileSync("/tmp/mdz-manifest-committato.json");
  const b = fs.readFileSync("/tmp/mdz-manifest-atteso.json");
  if (a.equals(b)) process.exit(0);
  const piatto = s => s.toString().replace(/\s+/g, " ").trim();
  console.error("      committato nel commit: " + piatto(a));
  console.error("      calcolato dai sorgenti: " + piatto(b));
  process.exit(1);
' || UGUALI=$?
if [ "$UGUALI" -ne 0 ]; then
  echo "STOP: api/_lib/contratto.json non combacia con i sorgenti di questo commit."
  echo "      Il manifest committato descrive un codice diverso da quello che sta salendo:"
  echo "      il controllo di versione mentirebbe, ed e' cio' che D-049 esiste per impedire."
  echo "      Rimedio: node scripts/web_guscio.js && git add api/_lib/contratto.json"
  exit 1
fi

echo "== 4/5 il database ha la FORMA che questo codice pretende? (D-063)"
# Il buco che questo passo chiude, pagato il 24/09. Il commit del promemoria aggiungeva una
# colonna in schema.sql e una SELECT che la usa. Il build e' passato: il passo 5 guarda il
# CONTENUTO di payload_cache, e il contratto (hash di build_reale + finestre + merceologia)
# non si muove per una colonna su prezzi_base. Il deploy e' andato Ready con il codice che
# chiedeva a Neon una colonna inesistente, e la funzione rispondeva 502 "database non
# raggiungibile" — il messaggio piu' fuorviante possibile, perche' il database era sano.
# Nessuno chiedeva se la STRUTTURA del database combaciasse col codice: ora lo si chiede qui.
# Verifica e non applica: il DDL resta un gesto sorvegliato dal Pi (D-035/036).
SCHEMA=0
node scripts/check_schema_db.js || SCHEMA=$?
if [ "$SCHEMA" -ne 0 ]; then
  echo
  echo "STOP: il database non ha le colonne che questo codice pretende (vedi sopra)."
  echo "      Il deploy si ferma QUI e la versione online resta quella di prima, intatta,"
  echo "      coerente col database che ha davanti."
  echo "      Rimedio, dal Pi (~5 s, idempotente, nessun dato toccato):"
  echo "        node scripts/sync.js --schema --url=\"\$DATABASE_URL_UNPOOLED\""
  exit 1
fi

echo "== 5/5 i numeri nel database sono stati calcolati con QUESTO codice? (D-049)"
# L'unica pretesa che vale la pena automatizzare: non "il codice e' valido" (lo dicono i
# test) ma "i dati che il sito servira' vengono da questo codice". Le tre asserzioni e il
# perche' di ognuna stanno nell'header di check_contratto.js.
#
# ATTENZIONE ALLA FORMA DI QUESTE DUE RIGHE. Con `set -e` attivo, scrivere
#     node scripts/check_contratto.js; CODE=$?
# fa terminare lo script sull'uscita != 0 PRIMA di arrivare alla riga dopo: il codice di
# uscita e' giusto (1, quindi il deploy si ferma) ma il messaggio col RIMEDIO non viene mai
# stampato, e chi legge il log su Vercel vede il controllo fallire senza sapere cosa fare.
# Misurato il 17/09 su questo stesso file, e presente da ieri anche in pubblica.sh.
# `if ! cmd` disattiva `set -e` per quel comando: e' il modo corretto di catturare un
# fallimento previsto. La variabile serve perche' dentro `if ! cmd` il valore di `$?` e'
# quello del test, non del comando (trappola gia' pagata in D-040).
CODE=0
node scripts/check_contratto.js || CODE=$?
if [ "$CODE" -ne 0 ]; then
  echo
  echo "STOP: i dati nel database non combaciano col codice di questo commit."
  echo "      Il deploy si ferma QUI e la versione online resta quella di prima, intatta."
  echo "      Rimedio, dal Pi (nessun deploy, ~70s):  node scripts/sync.js"
  echo "      poi ridai il via da Vercel (Redeploy) oppure fai un commit nuovo."
  exit 1
fi

echo
echo "✓ build pronto: guscio senza dati, carico pulito, manifest allineato, schema del database allineato, payload al contratto giusto"

if [ "${VERCEL_ENV:-}" = "preview" ]; then
  echo
  echo "== anteprima grafica: fixture sintetica isolata (nessun dato reale)"
  python3 scripts/seed.py --preview
  node scripts/check_preview.js
fi
