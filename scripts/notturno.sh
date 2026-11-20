#!/usr/bin/env bash
# MEDUZA · passata notturna: Aruba → XML su disco → classificazione → DATABASE.
#
#   crontab:  15 3 * * *  /home/pi/.openclaw/workspace-meduza/scripts/notturno.sh
#   NO: dal 23/09 la pianificazione e' un systemd timer, NON una riga di crontab.
#     systemd/meduza-notturno.timer   (OnCalendar=03:15, Persistent=true)
#     systemctl --user list-timers meduza-notturno.timer
#   Il cron utente non recupera le esecuzioni perse: a Pi spento alle 03:15 la passata non
#   avveniva mai e nessuno lo sapeva (capitato 2 volte in una settimana, il Pi non ha RTC).
#   Vedi D-061. Questo script resta invariato e lanciabile a mano.
#   a mano:   bash scripts/notturno.sh --forza      # ignora "niente di nuovo"
#             bash scripts/notturno.sh --locale     # scrive su DATABASE_URL_LOCAL
#
# ═══════════════════════ COSA E' CAMBIATO RISPETTO ALLA v1 (13/09) ═══════════════════════
# La v1 finiva su `build_reale.js`, cioe' sull'ARTEFATTO con i dati cotti dentro. Da D-035
# l'artefatto non contiene piu' dati e da D-036 la verita' che il cliente vede sta su Neon:
# una passata che si ferma a `build_reale.js` gira, esce 0, scrive "fine passata" nel log e
# NON aggiorna il sito di un millimetro. Un cron verde che non fa il suo lavoro e' peggio di
# un cron rotto, perche' nessuno lo va a guardare.
# Ultimo stadio, ora: `sync.js` verso il database gestito. `build_reale.js` NON e' piu' qui.
#
# ═══════════════════════════════ LE SCELTE, E IL PERCHE' ═══════════════════════════════
# FREQUENZA GIORNALIERA, NON ORARIA (D: "ogni giorno, di notte"). Lo SdI si riserva fino a
# 5 giorni per consegnare una fattura: "in tempo reale" e' un requisito falso su questa
# fonte. Una passata al giorno e' indistinguibile da una ogni ora nel risultato, e costa
# 1/24 delle chiamate a un backend che non e' nostro.
#
# FINESTRA 30 GIORNI, NON 1. La finestra e' sulla DATA DI RICEZIONE, e una fattura puo'
# comparire in ritardo o essere ri-consegnata. Con `--giorni=1` una consegna tardiva si
# perderebbe per sempre restando verde. Il dedup e' sul nome del file (`<idSdi>.xml`) e
# l'upsert e' su `(tenant_id, id_sdi)`: ri-guardare 30 giorni costa UNA LISTA, non 800
# download, ed e' idempotente per costruzione.
#
# UN LOCK, NON UNA SPERANZA. Verso Neon un sync interrotto a metà lascia una sessione
# `idle in transaction` che blocca `CREATE INDEX` SENZA DARE ERRORE: sei minuti di silenzio
# e diagnosi a mano su `pg_stat_activity`. Due passate sovrapposte (il cron mentre qualcuno
# lancia a mano) sono esattamente il modo in cui ci si arriva. `flock` non negoziabile.
#
# "NIENTE DI NUOVO" NON E' UN GUASTO, ED E' IL CASO NORMALE. Rileggere 88 MB di JSON e
# riscrivere due payload per zero fatture nuove sono ~4 minuti di CPU del Pi buttati. Si
# salta — ma solo se anche i file di CONFIGURAZIONE sono piu' vecchi dell'ultima uscita:
# una regola L0 nuova deve poter rientrare senza fatture nuove. `--forza` scavalca.
#
# NESSUN SEGRETO IN QUESTA RIGA E NESSUNO NELL'AMBIENTE DEL CRON. Le credenziali Aruba
# stanno in `data/aruba/credenziali.json` (600, fuori da git); l'URL del database si legge
# da `.env.local`. Una password in crontab finisce nei log di sistema e in `ps aux`.
#
# L'ESITO E' UN FILE, NON UN MESSAGGIO. Questo script non parla su Telegram: uno script di
# sistema che tiene in mano un token di canale e' un token in piu' da revocare. Scrive
# `tmp/notturno.stato.json`; e' l'agente a leggerlo e ad avvisare solo se serve.
set -uo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"
export PATH="/usr/local/bin:/usr/bin:/bin"

FORZA=0; LOCALE=0; GIORNI=30; TENANT=""; SENZA=0
for a in "$@"; do case "$a" in
  --tenant=*)   TENANT="${a#*=}" ;;
  --forza)      FORZA=1 ;;
  --locale)     LOCALE=1 ;;
  --senza-scarico) SENZA=1 ;;   # sul SERVER (D-276): gli XML li ha gia' portati il Pi, che e' l'unico a parlare con Aruba
  --giorni=*)   GIORNI="${a#*=}" ;;
  *) echo "argomento sconosciuto: $a" >&2; exit 64 ;;
esac; done

# MULTI-TENANT (D-165). Senza --tenant: layout storico (data/reale, tmp/notturno.*), identico a prima.
# Con --tenant=<id>: data/<id>/reale e tmp/notturno.<id>.* — un lock, un log e uno stato PER tenant,
# cosi' due passate di tenant diversi non si bloccano a vicenda e un guasto non copre l'altro.
# L'elenco dei tenant e il loop stanno in notturno_tutti.sh; questo script ne fa uno solo.
# URL del database: l'ambiente prima (sul server lo da' systemd da /etc/marginmaster/env), poi .env.local (Pi, storico).
url_db() {
  local v
  if [ "$LOCALE" = "1" ]; then v=$(sed -n 's/^DATABASE_URL_LOCAL=//p' .env.local 2>/dev/null | tr -d "\"'")
  else v="${DATABASE_URL_UNPOOLED:-}"; [ -z "$v" ] && v=$(sed -n 's/^DATABASE_URL_UNPOOLED=//p' .env.local 2>/dev/null | tr -d "\"'"); fi
  printf '%s' "$v"
}
if [ -n "$TENANT" ]; then
  case "$TENANT" in *[!a-z0-9_-]*|"") echo "tenant non valido: $TENANT" >&2; exit 64 ;; esac
  REALE="data/$TENANT/reale"; SUF=".$TENANT"; TARG="--tenant=$TENANT"
else
  REALE="data/reale"; SUF=""; TARG=""
fi
mkdir -p tmp
LOG="tmp/notturno${SUF}.log"
LOCK="tmp/notturno${SUF}.lock"
STATO="tmp/notturno${SUF}.stato.json"
T0=$(date +%s)

# ───────────────────────────────────────────────────────────── lock prima di tutto
# `-n` = non aspettare. Aspettare sarebbe peggio: alle 3:15 di domani ci sarebbero due
# passate in coda e la seconda lavorerebbe su dati che la prima sta riscrivendo.
exec 9>"$LOCK"
if ! flock -n 9; then
  echo "════════ $(date -Is) passata SALTATA: un'altra e' in corso (lock $LOCK)" >> "$LOG"
  exit 0
fi

exec >> "$LOG" 2>&1
echo "════════ $(date -Is) inizio passata notturna (giorni=$GIORNI forza=$FORZA locale=$LOCALE)"

# ────────────────────────────────────────────────────────────────── esito su file
# Scritto in OGNI uscita, anche in caso di crash del kernel a metà? No: in ogni uscita
# CONTROLLATA. La differenza la coglie chi legge, guardando `quando`: uno stato vecchio di
# piu' di un giorno vale come fallimento, ed e' per questo che il campo esiste.
stato() {  # stato <esito> <stadio> <messaggio>
  local esito="$1" stadio="$2" msg="$3"
  printf '{"quando":"%s","esito":"%s","stadio":"%s","messaggio":%s,"durata_s":%d,"nuove":%s,"log":"%s"}\n' \
    "$(date -Is)" "$esito" "$stadio" "$(printf '%s' "$msg" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))')" \
    "$(( $(date +%s) - T0 ))" "${NUOVE:-null}" "$LOG" > "$STATO"
  echo "· stato: $esito ($stadio) — $msg"
}
NUOVE=null

# ─────────────── il Pi non e' piu' l'unico a scrivere codice (D-051): la sua copia e' vecchia?
# Da quando il deploy parte dal push, il codice puo' cambiare su VS Code senza che questo Pi
# ne sappia niente. Questo script gira SEMPRE sulla copia che ha sul disco: se quella copia
# calcola i numeri in modo diverso da `origin/main`, ogni notte il database viene riscritto
# con il contratto VECCHIO, e il cancello dentro il build di Vercel blocchera' ogni push
# successivo — correttamente, ma senza che nessuno sappia perche'.
#
# NON SI FA `git pull` QUI, ed e' una scelta. Un pull automatico farebbe girare alle 3:15,
# senza nessuno che guarda, codice appena scritto e non provato sopra i dati veri del cliente:
# si scambierebbe un problema visibile con uno peggiore e silenzioso. Qui si GUARDA e si
# RIFERISCE; il pull lo fa una persona (o l'agente) sapendo cosa sta pubblicando.
#
# Il confronto usa `api/_lib/contratto.json` di `origin/main`, che e' tracciato ed e' una
# funzione pura dei sorgenti (D-051): si legge con `git show`, senza toccare la working copy.
# Il fetch non deve poter far fallire la passata: se la rete o la chiave mancano si prosegue,
# perche' pubblicare dati veri conta piu' di questo controllo.
DERIVA=""
CONTR_PI=$(node -p 'require("./config/contratto.js").versione()' 2>/dev/null || echo "?")
CONTR_GH="?"
if [ ! -e .git ]; then
  echo "   release del server (senza git): il codice e' quello rilasciato con deploy/rilascia.sh, nessun confronto con origin"
elif git fetch -q origin main 2>/dev/null; then
  CONTR_GH=$(git show origin/main:api/_lib/contratto.json 2>/dev/null \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(String(JSON.parse(s).versione||"?"))}catch(e){process.stdout.write("?")}})' 2>/dev/null || echo "?")
  if [ "$CONTR_PI" != "?" ] && [ "$CONTR_GH" != "?" ] && [ "$CONTR_PI" != "$CONTR_GH" ]; then
    DERIVA=1
    echo "   ⚠ codice del Pi INDIETRO rispetto a origin/main: contratto locale $CONTR_PI, su GitHub $CONTR_GH"
    echo "     la passata continua (dati freschi > dati vecchi), ma li calcola col codice di QUESTO disco"
  else
    echo "   codice allineato a origin/main (contratto $CONTR_PI)"
  fi
else
  echo "   ⚠ git fetch non riuscito: non so se il codice del Pi e' allineato a origin/main"
fi

# ───────────────────────────────────────────────── 1. scarico (l'unico stadio con rete)
# Se Aruba e' giu' o ha cambiato le credenziali ci si ferma QUI, e il database resta quello
# di ieri. Meglio vecchio e vero che ricostruito a metà: un cruscotto che mostra tre
# settimane di acquisti invece di cinque anni non sembra rotto, sembra un'azienda diversa.
echo "── 1/5 scarico incrementale (finestra $GIORNI giorni sulla data di ricezione)"
# ⚠️ IL CODICE D'USCITA SI CATTURA SULLA RIGA DEL COMANDO, MAI DENTRO `if ! cmd`.
# Vedi la nota lunga allo stadio 3: `if ! cmd; then CODE=$?` scrive SEMPRE 0.
if [ "$SENZA" = "1" ]; then
  echo "   saltato: gli XML li ha portati il Pi (unico a parlare con Aruba)"
else
  node scripts/scarica_xml.js --giorni="$GIORNI" $TARG; CODE=$?
  if [ "$CODE" -ne 0 ]; then
    stato "fallito" "scarico" "scarica_xml.js uscito $CODE: database lasciato invariato"
    exit 1
  fi
fi

# Quante ne ha portate a casa: lo dichiara `indice.json`, non lo indovino dal log.
NUOVE=$(python3 - <<PY
import json
try:
    d = json.load(open("$REALE/indice.json"))
    print(int(d.get("scaricati_ora") or 0))
except Exception:
    print(-1)
PY
)
echo "   fatture nuove scaricate: $NUOVE"

# ──────────────────────────────────────────── il salto: niente di nuovo E niente cambiato
# Distinguere "finestra vuota" da "tutto già visto" era un difetto aperto: `ingest.js`
# usciva 2 in entrambi i casi e un cron non puo' distinguere ok da guasto. Qui la
# distinzione e' un dato (`scaricati_ora`), non un codice d'uscita ambiguo.
# ─────────────────────────────── 2. backup di `correzione` — PRIMA del salto, sempre
# Sta qui e non in fondo per una ragione precisa: `correzione` la scrivono le PERSONE
# durante il giorno, non il flusso delle fatture. Metterlo dopo lo stadio 5 lo avrebbe
# legato all'arrivo di fatture nuove, cioe' l'unica cosa che NON c'entra: in una settimana
# senza passive (agosto chiuso, o semplicemente due giorni di calma) il cron avrebbe
# saltato ogni notte e non avrebbe copiato una sola delle correzioni fatte a mano. Il caso
# normale del notturno e' il salto: un backup che non gira nel caso normale non esiste.
# Non blocca la passata: se questa copia fallisce, i dati veri vanno pubblicati comunque.
echo "── 2/5 backup di correzione (l'unica tabella non rigenerabile)"
node scripts/backup_correzione.js $TARG; CODE=$?
if [ "$CODE" -ne 0 ]; then
  echo "   ⚠ backup_correzione.js uscito $CODE: la passata continua, ma la copia di oggi manca"
  BACKUP_KO=1
fi

# ──────────────────────────── 2b. documenti originali → database ("Apri fattura", D-075)
# Sta PRIMA del salto per la stessa ragione del backup: gira ogni notte, anche senza fatture
# nuove, cosi' un caricamento fallito ieri si ripara da solo stanotte. Costa una lettura degli
# XML sul disco e una query: i file con lo stesso sha256 non si ricaricano.
# Non blocca la passata: una fattura che non si apre dal sito e' meno grave di numeri vecchi.
echo "── 2b documenti originali (XML senza allegati) → database"
D_URL=$(url_db)
if [ -z "$D_URL" ]; then
  echo "   ⚠ manca l'URL del database in .env.local: documenti non caricati"
  DOC_KO=1
else
  node scripts/carica_documenti.js "--url=$D_URL" $TARG; CODE=$?
  if [ "$CODE" -ne 0 ]; then
    echo "   ⚠ carica_documenti.js uscito $CODE: la passata continua, ma le fatture nuove non si aprono dal sito"
    DOC_KO=1
  fi
fi

if [ "$NUOVE" = "0" ] && [ "$FORZA" = "0" ]; then
  CONFIG_PIU_NUOVA=$(find config -name '*.json' -newer $REALE/classificate.json 2>/dev/null | head -1)
  if [ -z "$CONFIG_PIU_NUOVA" ]; then
    # IL SALTO DEVE LASCIARE UNA TRACCIA NEL DATABASE, non solo nel log (23/09).
    # Saltare e' giusto — ma `generato` resta fermo, e l'eta' dei dati sul cruscotto si
    # misurava proprio su quello: un notturno vivo che salta due notti di fila faceva
    # comparire al cliente "⚠ DATI NON AGGIORNATI — l'aggiornamento automatico notturno
    # non e' andato a buon fine". Falso, e bruciava la credibilita' dell'unico cartello
    # che il cliente ha per accorgersi di un guasto vero senza la mia sentinella.
    # `tocca_verifica.js` scrive SOLO `payload_cache.verificato`: "la catena ha girato,
    # non c'era niente da fare". Non tocca `generato`, quindi il footer continua a dire
    # l'ora vera dei numeri.
    # NON blocca la passata: un timbro di freschezza mancato e' meno grave di dati veri
    # non pubblicati, e il salto non ha comunque niente da pubblicare.
    V_URL=$(url_db)
    node scripts/tocca_verifica.js "--url=$V_URL" $TARG; CODE=$?
    [ "$CODE" -ne 0 ] && echo "   ⚠ tocca_verifica.js uscito $CODE: il salto e' legittimo ma il database non lo sa; se si ripete, il cruscotto mostrera' un avviso di guasto falso"
    stato "ok" "salto" "nessuna fattura nuova in $GIORNI giorni e nessuna regola modificata: niente da ricalcolare${BACKUP_KO:+ (⚠ backup correzione fallito)}${DOC_KO:+ (⚠ documenti non caricati)}"
    echo "✓ $(date -Is) fine passata (salto legittimo)"
    exit 0
  fi
  echo "   0 fatture nuove, ma $CONFIG_PIU_NUOVA e' cambiata: si ricalcola"
fi

# ─────────────────────────────────────────── 2-3. lettura e classificazione (zero rete)
# ⚠️ `cmd; CODE=$?` PRIMA dell'`if`. Spostare `CODE=$?` sulla prima riga del corpo di
# `if ! cmd` NON basta, e sembra che basti: dentro quel ramo `$?` e' il risultato della
# NEGAZIONE, non del comando, quindi vale 0 PER COSTRUZIONE. Verificato:
#   f(){ return 7; }; if ! f; then echo $?; fi   →  stampa 0
# Il log scriveva "uscito 0" su ogni fallimento di ogni stadio, e un codice d'errore che
# dice "tutto bene" e' peggio di nessun codice: manda a cercare il guasto dove non e'.
# L'unico modo di leggerlo e' catturarlo sulla riga del comando e confrontarlo dopo.
echo "── 3/5 lettura XML → fatture.json"
node scripts/leggi_xml.js $TARG; CODE=$?
if [ "$CODE" -ne 0 ]; then
  stato "fallito" "lettura" "leggi_xml.js uscito $CODE: XML sul disco intatti, database invariato"
  exit 1
fi

echo "── 4/5 classificazione L0+L1+L2 → classificate.json"
node scripts/riclassifica.js $TARG; CODE=$?
if [ "$CODE" -ne 0 ]; then
  stato "fallito" "classificazione" "riclassifica.js uscito $CODE: database invariato"
  exit 1
fi

# ───────────────────────────────────────── 4. pubblicazione dei dati (NON un deploy)
# UNPOOLED e non il pooler: questo e' una sessione lunga con transazioni e un CREATE INDEX,
# cioe' esattamente il mestiere per cui il pooler e' lo strumento sbagliato.
# Le virgolette vanno via qui: `vercel env pull` scrive i valori quotati, e `pg` prende la
# virgoletta per un pezzo di hostname e muore con `getaddrinfo ENOTFOUND base`.
DEST="--url=$(url_db)"
if [ "$DEST" = "--url=" ]; then
  stato "fallito" "config" "manca l'URL del database in .env.local (locale=$LOCALE): dati classificati ma non pubblicati"
  exit 1
fi

# NESSUN ELENCO DI FINESTRE SCRITTO QUI (D-049). Prima c'era `--finestre=tutto,24m,12m,9m`,
# ed era la quarta copia dello stesso fatto: il default di sync.js, `MESI_DI`, la `Set` in
# api/_rotte/dati.js e questa riga. Quattro copie divergono sempre, e il 16/09 sono divergute.
# Ora l'elenco vive in `config/contratto.js` ed e' il DEFAULT di sync.js: chiamarlo senza
# `--finestre` aggiorna tutto cio' che il sito puo' servire. Aggiungere una finestra e' una
# riga in un file, e questo script non va toccato.
FIN=$(node -p 'require("./config/contratto.js").FINESTRE.join(",")')
echo "── 5/5 sync verso il database + payload $FIN (dal contratto, non da questo file)"
node scripts/sync.js "$DEST" $TARG; CODE=$?
if [ "$CODE" -ne 0 ]; then
  stato "fallito" "sync" "sync.js uscito $CODE: possibile sessione 'idle in transaction' da controllare in pg_stat_activity"
  exit 1
fi

# Se il codice del Pi e' indietro rispetto a GitHub, i dati sono freschi ma calcolati con la
# versione sbagliata: il database e `origin/main` non si parlano piu' e il cancello D-051
# fermera' il prossimo push. Non e' un "ok", e non e' un "fallito" (la passata ha funzionato):
# e' l'unico caso in cui il notturno riesce e lascia comunque un lavoro da fare.
if [ -n "$DERIVA" ]; then
  stato "attenzione" "codice-vecchio" "dati aggiornati ($NUOVE fatture nuove) ma calcolati col codice di QUESTO Pi, indietro rispetto a origin/main: contratto locale $CONTR_PI, su GitHub $CONTR_GH. Finche' non si fa 'git pull --rebase origin main' e poi 'node scripts/sync.js', ogni deploy da push si ferma al cancello del build (D-051) e il sito resta alla versione precedente.${BACKUP_KO:+ (⚠ backup correzione fallito)}${DOC_KO:+ (⚠ documenti non caricati)}"
else
  stato "ok" "completo" "$NUOVE fatture nuove, classificate e pubblicate sul database${BACKUP_KO:+ (⚠ backup correzione fallito)}${DOC_KO:+ (⚠ documenti non caricati)}"
fi
echo "✓ $(date -Is) fine passata notturna in $(( $(date +%s) - T0 ))s"
