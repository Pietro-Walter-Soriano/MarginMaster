#!/usr/bin/env bash
# Pubblicazione della demo Meduza su Vercel — UNICA rotta ammessa.
#
#   bash scripts/pubblica.sh
#
# ============================ COSA E' CAMBIATO (D-035) ============================
# Prima questo script pubblicava un HTML da 4 MB con le fatture del cliente cotte dentro,
# e per farlo doveva scegliere una finestra di mesi che stesse sotto i 4,4 MB serverless.
# Ora pubblica un GUSCIO da 15 KB senza un solo dato del cliente: i dati stanno nel
# database e li serve `api/dati.js` a runtime.
#
# CONSEGUENZE PRATICHE:
#   · niente parametro `mesi`: la finestra la sceglie il browser (?finestra=24m).
#   · aggiornare i dati NON e' un deploy: e' `node scripts/sync.js`.
#   · questo script serve solo quando cambia il CODICE.
#
# PERCHE' ESISTE ANCORA. Finche' `git.deploymentEnabled` resta false (D-032), il deploy
# e' manuale. La premessa di D-032 e' decaduta — l'artefatto non contiene piu' dati del
# cliente — ma si riaccende il deploy da git solo DOPO che questo giro ha funzionato in
# produzione almeno una volta. Riaccenderlo prima significa sostituire la demo
# funzionante con un sito che non sa dove sono i dati.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STAGE="${MEDUZA_STAGE:-/tmp/mdz-deploy}"
VERCEL="$ROOT/node_modules/.bin/vercel"

cd "$ROOT"
[ -x "$VERCEL" ] || { echo "manca $VERCEL"; exit 1; }

# Lo stage vive in /tmp e /tmp SI SVUOTA al reboot: se manca, si ricrea. Prima qui c'era
# un `exit 1` e il risultato era una pubblicazione bloccata da una directory temporanea.
# L'unica cosa non rigenerabile e' il link al progetto: .vercel/project.json, che sta nel
# repo. Lo stage esiste perche' la CLI rispetta .gitignore in upload e `private/` e'
# gitignorato: deployando dalla root, cruscotto.html e app.js non salirebbero mai.
if [ ! -d "$STAGE/.vercel" ]; then
  echo "== 0/4 stage assente, lo ricreo da .vercel/ del repo"
  [ -f "$ROOT/.vercel/project.json" ] || { echo "STOP: manca $ROOT/.vercel/project.json (progetto non linkato)"; exit 1; }
  mkdir -p "$STAGE/.vercel"
  cp "$ROOT/.vercel/project.json" "$STAGE/.vercel/project.json"
  printf 'Stage di deploy Meduza, rigenerabile: vedi scripts/pubblica.sh.\n' > "$STAGE/.vercel/README.txt"
  # Niente .gitignore nello stage: e' proprio cio' che si vuole evitare.
fi

echo "== 1/4 guscio + app (zero dati del cliente)"
node scripts/web_guscio.js

# La verifica si e' CAPOVOLTA rispetto a prima: non si controlla che i dati veri ci siano,
# si controlla che NON ci siano. Il guscio finisce in git, quindi un numero del cliente
# qui dentro e' un dato pubblicato al primo commit.
BYTES=$(stat -c%s private/cruscotto.html)
echo "   guscio: $((BYTES/1024)) KB"
[ "$BYTES" -lt 307200 ] || { echo "STOP: guscio $((BYTES/1024)) KB — sospetto rientro dei dati inline"; exit 1; }
if grep -qE '"fonte":"(aruba|fattura)"' private/cruscotto.html; then
  echo "STOP: il guscio contiene un payload reale, non deve"; exit 1
fi
if grep -qE '\b[0-9]{11}\b' private/cruscotto.html; then
  echo "STOP: il guscio contiene sequenze di 11 cifre (P.IVA?)"; exit 1
fi

echo "== 2/4 i dati nel database devono combaciare col codice che sto deployando (D-049)"
# QUESTO PASSO E' CAMBIATO IL 16/09 ED E' IL CANCELLO CHE CHIUDE IL DIFETTO.
# Prima STAMPAVA payload_cache e non pretendeva niente: il difetto che ha messo in vetrina
# KPI vecchi (finestre `tutto` e `12m` indietro di due deploy) passava da qui producendo
# una tabella dall'aspetto sanissimo. Un controllo che stampa non e' un controllo.
# Ora sono TRE pretese, e ognuna e' un STOP:
#   1. tutte le finestre pubblicate esistono         → niente "dati non disponibili" in demo
#   2. tutte dichiarano fonte=aruba                  → niente sintetico dietro il login vero
#   3. tutte hanno il CONTRATTO del codice in stage  → niente codice nuovo su payload vecchio
# Cosi' la rotta "pubblico il codice e i dati me li ricordo dopo" non esiste piu': fallisce
# PRIMA di toccare Vercel, cioe' mentre costa 70 secondi e non una figura davanti al cliente.
#
# Il controllo NON si salta quando manca la connessione. Prima usciva 0 con un warning, e
# un cancello che si apre da solo quando non riesce a guardare e' l'unica cosa peggiore di
# nessun cancello: il caso "non ho l'URL" e il caso "i dati sono vecchi" sono lo stesso
# comportamento visibile. Sul Pi l'URL c'e' sempre; se non c'e', si passa MEDUZA_FORZA=1
# a mano, e allora e' una scelta di chi pubblica.
# Il controllo sta in uno SCRIPT e non piu' qui dentro come `node -e`. La ragione e' che
# un controllo inline in questo file non si puo' provare senza deployare: l'unico modo di
# sapere se il cancello si chiudeva davvero era pubblicare in produzione, cioe' sperarci.
# Come comando ha un test che gli sporca il database e pretende l'uscita 1 (D-047: si
# asserisce il sintomo, eseguendolo). Le tre pretese e il perche' stanno nel suo header.
#
# LA FORMA DI QUESTE RIGHE E' STATA CORRETTA IL 17/09. Prima era:
#     node scripts/check_contratto.js; CODE=$?
# e con `set -e` (riga 22) quel `;` non fa quello che sembra: lo script MUORE sull'uscita
# != 0 prima di eseguire la riga successiva. Il cancello si chiudeva — uscita 1, nessun
# deploy — ma il messaggio "STOP: i dati nel database non combaciano" e il rimedio non
# venivano MAI stampati. Un cancello che si chiude senza dire perche' costa la mezz'ora
# che serve a capire da soli una cosa che lo script sapeva gia'. `|| CODE=$?` disattiva
# `set -e` per quel comando: e' il modo corretto di gestire un fallimento previsto.
CODE=0
node scripts/check_contratto.js || CODE=$?
if [ "$CODE" -ne 0 ]; then
  echo "STOP: i dati nel database non combaciano col codice che stai pubblicando."
  exit 1
fi

echo "== 3/4 copia nello stage $STAGE"
cp vercel.json "$STAGE/vercel.json"
mkdir -p "$STAGE/api/_lib" "$STAGE/private"
cp api/gate.js api/dati.js "$STAGE/api/"
cp api/_lib/auth.js api/_lib/db.js "$STAGE/api/_lib/"
# Il manifest del contratto (D-049): senza, api/dati.js perde il controllo di versione e
# torna a servire in silenzio qualunque payload trovi. L'ha appena riscritto web_guscio.js
# al passo 1, quindi descrive ESATTAMENTE il codice che sta salendo.
[ -f api/_lib/contratto.json ] || { echo "STOP: manca api/_lib/contratto.json (web_guscio.js non l'ha scritto)"; exit 1; }
cp api/_lib/contratto.json "$STAGE/api/_lib/"
cp private/cruscotto.html private/app.js "$STAGE/private/"
# `pg` serve alla funzione: senza, api/dati.js muore in import e il cruscotto resta vuoto.
cp package.json "$STAGE/package.json"

echo "== 4/4 deploy produzione"
# --scope NON e' ridondante, e la sua assenza costa una diagnosi sbagliata (D-042).
# Il 15/09 il deploy e' morto con `Error: Not authorized` mentre `vercel whoami` rispondeva
# e `vercel project ls` ELENCAVA il progetto: sembrava un token scaduto, non lo era. Il
# `currentTeam` in ~/.local/share/com.vercel.cli/config.json e' l'ID interno del team
# (team_Pue...), mentre `vercel teams ls` espone lo SLUG (walters-projects-12714507): con
# il solo ID, la CLI legge ma non pubblica. Passando lo slug il deploy e' andato in 16 s.
# Sta in una variabile perche' il giorno che il progetto cambia team questo file deve
# fallire con un nome sbagliato in chiaro, non con "Not authorized".
SCOPE="${MEDUZA_SCOPE:-walters-projects-12714507}"
echo "   scope: $SCOPE"
cd "$STAGE" && "$VERCEL" deploy --prod --yes --scope "$SCOPE"

echo
echo "verifiche attese:"
curl -s -o /dev/null -w "  /            -> HTTP %{http_code}  (401 = gate attivo)\n" \
  https://gestionale-meduza.vercel.app/ || true
curl -s -o /dev/null -w "  /api/dati    -> HTTP %{http_code}  (401 = i dati non escono senza cookie)\n" \
  https://gestionale-meduza.vercel.app/api/dati?finestra=24m || true
curl -s -o /dev/null -w "  /app.js      -> HTTP %{http_code}  (401 = nemmeno il codice)\n" \
  https://gestionale-meduza.vercel.app/app.js || true
