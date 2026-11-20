#!/usr/bin/env bash
# MarginMaster — rilascio sul VPS, con cancello e rollback.
#
#   bash deploy/rilascia.sh [<ref-git>]        (default: HEAD del repo da cui lo lanci)
#
# Cosa fa, in ordine. Ogni passo che fallisce FERMA il rilascio e lascia online la versione di prima, intatta:
#   1. impacchetta il codice del commit (git archive: niente data/, niente .env, niente segreti) e lo carica in
#      /opt/marginmaster/releases/<sha>
#   2. installa le dipendenze di produzione e costruisce il guscio del front-end (web_guscio.js)
#   3. CANCELLO (lo stesso di build_vercel.sh): carico pulito, manifest = sorgenti, schema del database = codice,
#      payload = contratto (check_carico / check_schema_db / check_contratto) contro il database LOCALE
#   4. sposta il collegamento `current`, riavvia il servizio, aspetta /readyz
#   5. se /readyz non risponde: torna alla release precedente e riavvia
# Si tengono le ultime 5 release.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
HOST="${MM_HOST:-meduza-server}"
REF="${1:-HEAD}"
SHA="$(git rev-parse --short=10 "$REF")"
REL="/opt/marginmaster/releases/$SHA"
echo "== rilascio $SHA su $HOST"

if [ "$REF" = "HEAD" ] && ! git diff --quiet HEAD -- api src server scripts config deploy static package.json package-lock.json; then
  echo "STOP: ci sono modifiche non committate nel codice: si rilascia solo cio' che e' committato"; exit 1
fi

echo "== 1/5 carico"
git archive --format=tar "$REF" | ssh -o BatchMode=yes "$HOST" "rm -rf '$REL' && mkdir -p '$REL' && tar -x -C '$REL'"

echo "== 2-3/5 dipendenze, guscio, cancello"
ssh -o BatchMode=yes "$HOST" "set -euo pipefail; cd '$REL';
  npm ci --omit=dev --no-audit --no-fund --loglevel=error;
  node scripts/web_guscio.js >/dev/null;
  ln -sfn /var/lib/marginmaster/data '$REL/data'; ln -sfn /var/lib/marginmaster/tmp '$REL/tmp';
  chmod -R a+rX '$REL'" 
# i controlli leggono il database: girano come l'utente del servizio, che e' l'unico a poter leggere /etc/marginmaster/env
ssh -o BatchMode=yes "$HOST" "sudo -u marginmaster bash -c 'set -euo pipefail; set -a; . /etc/marginmaster/env; set +a; cd $REL;
  node scripts/check_carico.js --silenzio;
  node scripts/check_schema_db.js;
  node scripts/check_contratto.js'" || { echo "STOP: il cancello non passa. Online resta la versione di prima."; exit 1; }

echo "== 4/5 attivazione"
PREC="$(ssh -o BatchMode=yes "$HOST" "readlink -f /opt/marginmaster/current || true")"
ssh -o BatchMode=yes "$HOST" "echo '$SHA' > '$REL/RELEASE'; ln -sfn '$REL' /opt/marginmaster/current.new && mv -Tf /opt/marginmaster/current.new /opt/marginmaster/current && sudo systemctl restart marginmaster"

echo "== 5/5 verifica"
for i in $(seq 1 20); do
  if ssh -o BatchMode=yes "$HOST" "curl -fsS -m 3 http://127.0.0.1:3000/readyz >/dev/null"; then
    echo "OK: $SHA online"
    ssh -o BatchMode=yes "$HOST" "cd /opt/marginmaster/releases && ls -1t | tail -n +6 | xargs -r rm -rf"
    exit 0
  fi
  sleep 1
done
echo "FALLITO: il servizio non e' pronto."
if [ -n "$PREC" ] && [ -d "$PREC" ]; then
  echo "rollback a $PREC"
  ssh -o BatchMode=yes "$HOST" "ln -sfn '$PREC' /opt/marginmaster/current.new && mv -Tf /opt/marginmaster/current.new /opt/marginmaster/current && sudo systemctl restart marginmaster"
fi
ssh -o BatchMode=yes "$HOST" "sudo journalctl -u marginmaster -n 30 --no-pager" || true
exit 1
