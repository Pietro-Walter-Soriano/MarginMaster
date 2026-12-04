#!/usr/bin/env bash
# MEDUZA · passata notturna DEL PI (D-276): l'unica cosa che il Pi fa per il gestionale.
# Aruba blocca l'IP del server (OVH UK), quindi il Pi scarica gli XML e li porta sul server; il server
# li legge, classifica e scrive nel SUO database (marginmaster-notturno.service). Il Pi non tocca nessun database.
#   bash scripts/notturno_pi.sh [--giorni=N] [--solo=<tenant>] [--senza-server]
set -uo pipefail
cd "$(dirname "$0")/.."
export PATH="/usr/local/bin:/usr/bin:/bin"
HOST="${MM_HOST:-meduza-server-cf}"; DEST="/var/lib/marginmaster/data"
GIORNI=30; SOLO=""; AVVIA=1
for a in "$@"; do case "$a" in --giorni=*) GIORNI="${a#*=}" ;; --solo=*) SOLO="${a#*=}" ;; --senza-server) AVVIA=0 ;; *) echo "argomento sconosciuto: $a" >&2; exit 64 ;; esac; done
mkdir -p tmp; LOG=tmp/notturno_pi.log; STATO=tmp/notturno_pi.stato.json
exec 9>tmp/notturno_pi.lock; flock -n 9 || { echo "$(date -Is) saltata: un'altra passata e' in corso" >> "$LOG"; exit 0; }
exec >> "$LOG" 2>&1
T0=$(date +%s); echo "════════ $(date -Is) passata del Pi (giorni=$GIORNI)"
SSHO="ssh -o BatchMode=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=8"
declare -A ESITO; KO=0; NUOVE=0
for d in data/*/; do
  t="$(basename "$d")"; [ -f "$d/aruba/credenziali.json" ] || continue
  [[ "$t" =~ ^[a-z][a-z0-9_-]{1,31}$ ]] || continue; [ -n "$SOLO" ] && [ "$SOLO" != "$t" ] && continue
  echo "──── tenant $t: scarico da Aruba"
  node scripts/scarica_xml.js --giorni="$GIORNI" --tenant="$t"; CODE=$?
  if [ "$CODE" -ne 0 ]; then ESITO[$t]="scarico fallito (exit $CODE)"; KO=1; echo "   ✗ ${ESITO[$t]}"; continue; fi
  n=$(python3 -c "import json;print(int(json.load(open('data/$t/reale/indice.json')).get('scaricati_ora') or 0))" 2>/dev/null || echo 0); NUOVE=$((NUOVE+n))
  echo "   fatture nuove: $n · invio al server"
  ok=0
  for i in 1 2 3; do
    rsync -rt --partial --no-perms --no-owner --no-group --chmod=D2775,F664 -e "$SSHO" "data/$t/reale/xml/" "$HOST:$DEST/$t/reale/xml/" \
    && rsync -t --no-perms --no-owner --no-group --chmod=F664 -e "$SSHO" "data/$t/reale/indice.json" "$HOST:$DEST/$t/reale/" \
    && rsync -t --no-perms --no-owner --no-group --chmod=F664 -e "$SSHO" "data/$t/tenant.json" "$HOST:$DEST/$t/" && { ok=1; break; }
    echo "   invio: tentativo $i fallito, riprovo"; sleep 10
  done
  if [ "$ok" = 1 ]; then ESITO[$t]="ok ($n nuove)"; else ESITO[$t]="invio al server fallito"; KO=1; fi
done
SRV="non avviato"
if [ "$AVVIA" = 1 ]; then
  echo "──── server: passata di lettura/classificazione/database"
  $SSHO "$HOST" "sudo systemctl start marginmaster-notturno.service"; CS=$?
  SRV=$($SSHO "$HOST" "python3 -c \"import json;d=json.load(open('/var/lib/marginmaster/tmp/notturno.stato.json'));print(d['esito']+': '+d['messaggio'][:200])\"" 2>/dev/null || echo "stato illeggibile")
  [ "$CS" -ne 0 ] && KO=1; case "$SRV" in ok:*) ;; *) KO=1 ;; esac
  echo "   server: $SRV"
fi
# Neon (copia letta da Vercel, finche' il sito vero e' li): stessa passata, dagli XML appena scaricati. Salta da sola se non c'e' niente di nuovo.
if [ "$AVVIA" = 1 ]; then
  echo "──── Neon/Vercel: lettura, classificazione, sync (notturno_tutti --senza-scarico)"
  bash scripts/notturno_tutti.sh --senza-scarico; CN=$?
  if [ "$CN" -ne 0 ]; then KO=1; SRV="$SRV · NEON FALLITO (exit $CN)"; echo "   ✗ Neon: exit $CN"; fi
fi
python3 - "$KO" "$NUOVE" "$SRV" "$(( $(date +%s) - T0 ))" "$(for k in "${!ESITO[@]}"; do echo "$k=${ESITO[$k]}"; done)" <<'PY'
import json, sys, datetime
ko, nuove, srv, dur, righe = sys.argv[1:6]
per = dict(r.split("=", 1) for r in righe.splitlines() if "=" in r)
json.dump({"quando": datetime.datetime.now().astimezone().isoformat(timespec="seconds"), "esito": "fallito" if ko == "1" else "ok",
           "stadio": "pi-aruba", "messaggio": "; ".join(f"{k}: {v}" for k, v in per.items()) + " · server " + srv,
           "durata_s": int(dur), "nuove": int(nuove), "tenant": per, "server": srv}, open("tmp/notturno_pi.stato.json", "w"), ensure_ascii=False)
# stesso contenuto nel file che legge la sentinella (formato di sempre): niente falso allarme per "stato vecchio di un giorno"
import shutil; shutil.copyfile("tmp/notturno_pi.stato.json", "tmp/notturno.stato.json")
PY
echo "✓ $(date -Is) fine passata del Pi in $(( $(date +%s) - T0 ))s (ko=$KO)"
exit $KO
