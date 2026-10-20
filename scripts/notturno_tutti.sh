#!/usr/bin/env bash
# MEDUZA · passata notturna su TUTTI i tenant (D-165).
#
# Un tenant = una cartella data/<id>/ con aruba/credenziali.json. Per ognuno lancia notturno.sh
# --tenant=<id>, che ha il suo lock, il suo log (tmp/notturno.<id>.log) e il suo stato
# (tmp/notturno.<id>.stato.json). Un guasto di un tenant NON ferma gli altri: l'esito complessivo
# e' 1 se almeno uno e' fallito, ma tutti hanno girato.
#
#   a mano:  bash scripts/notturno_tutti.sh [--forza] [--locale] [--giorni=N]
#            bash scripts/notturno_tutti.sh --solo=meduza
#
# NON e' ancora agganciato al timer: finche' il tenant storico sta in data/reale (senza id) il
# timer continua a lanciare notturno.sh. Si sposta il timer qui nella stessa finestra della rinomina.
set -uo pipefail
cd "$(dirname "$0")/.."
SOLO=""; ARGS=()
for a in "$@"; do case "$a" in --solo=*) SOLO="${a#*=}" ;; *) ARGS+=("$a") ;; esac; done

TENANTS=()
for d in data/*/; do
  id="$(basename "$d")"
  [ -f "$d/aruba/credenziali.json" ] || continue
  [[ "$id" =~ ^[a-z][a-z0-9_-]{1,31}$ ]] || continue
  [ -n "$SOLO" ] && [ "$SOLO" != "$id" ] && continue
  TENANTS+=("$id")
done
[ "${#TENANTS[@]}" -gt 0 ] || { echo "nessun tenant con data/<id>/aruba/credenziali.json" >&2; exit 64; }

KO=0
for t in "${TENANTS[@]}"; do
  echo "──── tenant $t"
  bash scripts/notturno.sh --tenant="$t" "${ARGS[@]}" || { KO=1; echo "   ✗ $t: notturno uscito con errore, proseguo con gli altri"; }
done
exit $KO
