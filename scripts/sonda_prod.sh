#!/usr/bin/env bash
# Sonda di produzione: login al gate + N letture di /api/dati, con i codici HTTP.
#
#   bash scripts/sonda_prod.sh [tentativi] [finestra]
#
# Esiste perche' la stessa verifica fatta inline si e' rotta due volte sul quoting della
# password (e una volta mi ha fatto credere che il gate fosse guasto quando era sano):
# la password non passa mai per la riga di comando, si legge da data/segreti/gate.txt e
# viaggia in un file temporaneo a 600 distrutto con shred.
set -euo pipefail
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

N="${1:-3}"
FIN="${2:-tutto}"
BASE="${MEDUZA_URL:-https://gestionale-meduza.vercel.app}"
GATE="data/segreti/gate.txt"
[ -f "$GATE" ] || { echo "manca $GATE"; exit 1; }

# Il file usa "password: valore" con i DUE PUNTI. Splittare su "=" invia una password
# vuota e produce un 401 che sembra un guasto del gate: e' successo davvero.
UT=$(awk -F': *' '/^utente:/{print $2; exit}'   "$GATE" | tr -d ' \r\n')
PW=$(awk    '/^password:/{sub(/^password:[ \t]*/,""); print; exit}' "$GATE" | tr -d '\r\n')
[ -n "$PW" ] || { echo "password vuota: controlla il formato di $GATE"; exit 1; }
echo "utente: $UT · password: ${#PW} caratteri · $BASE"

J=$(mktemp); B=$(mktemp); chmod 600 "$J" "$B"
trap 'shred -u "$B" 2>/dev/null || rm -f "$B"; rm -f "$J"' EXIT

# --data-urlencode: la password puo' contenere caratteri speciali per la shell e per l'URL.
curl -sS -c "$J" -o /dev/null -w "login            -> HTTP %{http_code}  (303 = entra)\n" \
  --data-urlencode "utente=$UT" --data-urlencode "password=$PW" "$BASE/api/gate"

for i in $(seq 1 "$N"); do
  curl -sS -b "$J" -D "$B" -o /tmp/mdz_dati.json \
    -w "dati [$i/$N] $FIN -> HTTP %{http_code}  %{size_download} byte  %{time_total}s\n" \
    "$BASE/api/dati?finestra=$FIN" || true
  grep -i '^x-meduza-generato' "$B" | sed 's/^/                    /' || true
  # `verificato` accanto a `generato`, perche' la domanda vera davanti a un cruscotto che
  # sembra fermo e' quale dei due sia indietro (D-060): se `generato` e' vecchio ma
  # `verificato` e' di stanotte, il notturno e' vivo e non c'erano fatture nuove — non c'e'
  # niente da riparare. Senza questa riga la sonda mostrava solo l'eta' dei dati, cioe' il
  # dato che ha fatto sembrare guasto un cron sano il 23/09.
  grep -i '^x-meduza-verificato' "$B" | sed 's/^/                    /' || true
  head -c 160 /tmp/mdz_dati.json | grep -o '"errore":"[^"]*"' | sed 's/^/                    /' || true
done
