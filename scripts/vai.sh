#!/usr/bin/env bash
# MEDUZA · un comando dalle credenziali (o da uno ZIP) al cruscotto.
#
#   ./scripts/vai.sh                      # credenziali Aruba, finestra 45 giorni
#   ./scripts/vai.sh 60                   # credenziali Aruba, finestra 60 giorni
#   ./scripts/vai.sh ~/Downloads/fatt.zip # ZIP scaricato a mano dal pannello
#   ./scripts/vai.sh data/aruba/xml/      # cartella di XML gia' sul disco
#
# Perche' un wrapper e non un argomento sulla riga di comando: una password in
# argv finisce nella cronologia della shell e in `ps aux`, visibile a qualunque
# processo dello stesso utente. Qui non tocca il disco e non tocca la history.
#
# Perche' due modi: le rotte automatiche (API documentata / backend del pannello)
# dipendono da permessi Aruba che NON controlliamo — il direct grant OIDC puo'
# rispondere `unauthorized_client` e in quel caso nessuna credenziale ci salva.
# La rotta ZIP non ha prerequisiti: un umano scarica, noi leggiamo. E' la rotta
# che garantisce dati reali sul cruscotto anche nel giorno peggiore.
set -euo pipefail
cd "$(dirname "$0")/.."

ARG="${1:-45}"

# ── ZIP o cartella: rotta D, nessuna credenziale ──────────────────────────────
if [ -e "$ARG" ]; then
  echo "→ ingestione da file locali (rotta D, nessuna credenziale)"
  node scripts/ingest_zip.js "$@"
  echo
  echo "Apri: dist/meduza-reale.html"
  exit 0
fi

# ── credenziali: rotte A/B ────────────────────────────────────────────────────
case "$ARG" in
  ''|*[!0-9]*)
    echo "✗ '$ARG' non e' un numero di giorni ne' un percorso esistente." >&2
    echo "  Uso: ./scripts/vai.sh [giorni] | ./scripts/vai.sh <file.zip|cartella>" >&2
    exit 64 ;;
esac
GIORNI="$ARG"

if [ -z "${ARUBA_USER:-}" ]; then
  read -r -p "utente Aruba: " ARUBA_USER
fi
if [ -z "${ARUBA_PASS:-}" ]; then
  read -r -s -p "password Aruba: " ARUBA_PASS
  echo
fi
export ARUBA_USER ARUBA_PASS

echo "→ ingestione ultimi ${GIORNI} giorni (data di ricezione), sola lettura"
if node scripts/ingest.js "--giorni=${GIORNI}"; then
  echo
  echo "Apri: dist/meduza-reale.html"
  exit 0
fi

# Le rotte automatiche sono cadute. NON finisce qui: si dice cosa fare, e la
# cosa da fare e' un'operazione da 5 minuti che funziona sempre.
cat >&2 <<'FINE'

──────────────────────────────────────────────────────────────────────────────
Le rotte automatiche non sono praticabili con questo account (motivo qui sopra).
Il cruscotto con i dati reali si fa comunque, ORA, senza aspettare Aruba:

  1. pannello Aruba → Fatture ricevute
  2. filtra per data di RICEZIONE (ultimi 2-3 mesi)
  3. Seleziona tutti → Azioni → Scarica XML   (esce uno ZIP)
  4. ./scripts/vai.sh /percorso/dello/scarico.zip

Cinque minuti di lavoro umano, zero credenziali nostre, stesso risultato a valle.
──────────────────────────────────────────────────────────────────────────────
FINE
exit 1
