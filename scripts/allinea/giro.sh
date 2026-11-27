#!/usr/bin/env bash
# D-284: un giro di allineamento Neon <-> server, da cron ogni 10 minuti. Un solo giro alla volta (flock), log in data/allinea/giro.log.
cd "$(dirname "$0")/../.." || exit 1
exec 9>/tmp/allinea.lock; flock -n 9 || exit 0
{ echo "== $(date '+%F %T')"; /usr/bin/env node scripts/allinea/allinea.js --auto 2>&1 | grep -v -iE "warning|libpq|sslmode|To prepare|^$"; echo "exit ${PIPESTATUS[0]}"; } >> data/allinea/giro.log 2>&1
tail -n 400 data/allinea/giro.log > data/allinea/giro.log.tmp && mv data/allinea/giro.log.tmp data/allinea/giro.log
