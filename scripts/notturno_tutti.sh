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
  if printf '%s\n' "${ARGS[@]:-}" | grep -qx -- '--senza-scarico'; then
    [ -f "$d/tenant.json" ] && [ -d "$d/reale/xml" ] || continue     # server (D-276): niente credenziali Aruba, solo XML portati dal Pi
  else
    [ -f "$d/aruba/credenziali.json" ] || continue
  fi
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
# Stato AGGREGATO per chi legge un file solo (la sentinella su Telegram leggeva tmp/notturno.stato.json,
# che dopo il passaggio ai tenant non lo scrive piu' nessuno: lo stato vecchio di un giorno vale come
# fallimento, quindi sarebbe scattato un falso allarme). Peggiore esito fra i tenant, piu' il dettaglio.
python3 - "${TENANTS[@]}" <<'PY'
import json, sys, datetime
ordine = {"ok": 0, "attenzione": 1, "fallito": 2}
per, peggio = {}, "ok"
for t in sys.argv[1:]:
    try:
        s = json.load(open(f"tmp/notturno.{t}.stato.json"))
    except Exception as e:
        s = {"esito": "fallito", "stadio": "stato", "messaggio": f"stato di {t} illeggibile: {e}", "quando": None}
    per[t] = s
    if ordine.get(s.get("esito"), 2) > ordine.get(peggio, 0): peggio = s.get("esito", "fallito")
bad = [t for t, s in per.items() if s.get("esito") != "ok"]
msg = "tutti i tenant ok: " + ", ".join(f"{t} ({s.get('stadio')})" for t, s in per.items()) if not bad else \
      "; ".join(f"{t}: {per[t].get('esito')} ({per[t].get('stadio')}) {per[t].get('messaggio')}" for t in bad)
quando = min((s.get("quando") for s in per.values() if s.get("quando")), default=None) or datetime.datetime.now().astimezone().isoformat(timespec="seconds")
json.dump({"quando": quando, "esito": peggio, "stadio": "multi-tenant", "messaggio": msg,
           "durata_s": sum(int(s.get("durata_s") or 0) for s in per.values()),
           "nuove": sum(int(s.get("nuove") or 0) for s in per.values()), "tenant": per, "log": "tmp/notturno.<id>.log"},
          open("tmp/notturno.stato.json", "w"), ensure_ascii=False)
PY
exit $KO
