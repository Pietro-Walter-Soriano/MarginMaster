#!/usr/bin/env bash
# D-284: i numeri progressivi (id) di Neon e del server non si devono piu' incontrare.
# Neon genera id DISPARI, il server id PARI, tutti oltre il massimo gia' usato da una delle due parti.
# Idempotente: rilanciato, riparte comunque oltre il massimo (non torna mai indietro). Uso:  bash scripts/allinea/sequenze.sh [--applica]
set -euo pipefail
cd "$(dirname "$0")/../.."
DU=$(grep '^DATABASE_URL_UNPOOLED=' .env.local | cut -d= -f2- | sed "s/^[\"']//;s/[\"']\$//")
SSH="ssh -o BatchMode=yes meduza-server-cf"
cat > /tmp/seq_mx.sql <<'SQL'
select s.sequencename, coalesce(s.last_value,0),
 (xpath('/row/m/text()', query_to_xml(format('select coalesce(max(id),0) m from public.%I', regexp_replace(s.sequencename,'_id_seq$','')), false, true, '')))[1]::text, s.increment_by
from pg_sequences s where s.schemaname='public' and s.sequencename ~ '_id_seq$' and s.sequencename not in ('audit_id_seq','audit_istantanea_id_seq','sync_log_id_seq') order by 1;
SQL
psql "$DU" -At -F' ' -f /tmp/seq_mx.sql 2>/dev/null | sort > /tmp/sq_n.txt
scp -q /tmp/seq_mx.sql meduza-server-cf:/var/tmp/seq_mx.sql
$SSH 'chmod 644 /var/tmp/seq_mx.sql; sudo -n -u postgres psql -At -F" " -d meduza -f /var/tmp/seq_mx.sql; rm -f /var/tmp/seq_mx.sql' | sort > /tmp/sq_v.txt
join /tmp/sq_n.txt /tmp/sq_v.txt | awk '{
  m=$2; if($3>m)m=$3; if($6>m)m=$6; if($7>m)m=$7;
  n=m+10; if(n%2==0)n++;           # dispari
  v=m+11; if(v%2==1)v++;           # pari
  printf "ALTER SEQUENCE public.%s INCREMENT BY 2 RESTART WITH %d;|ALTER SEQUENCE public.%s INCREMENT BY 2 RESTART WITH %d;\n",$1,n,$1,v }' > /tmp/sq_alter.txt
cut -d'|' -f1 /tmp/sq_alter.txt > /tmp/sq_neon.sql; cut -d'|' -f2 /tmp/sq_alter.txt > /tmp/sq_vps.sql
echo "sequenze da separare: $(wc -l < /tmp/sq_alter.txt)"; head -3 /tmp/sq_alter.txt
if [ "${1:-}" = "--applica" ]; then
  ( echo "BEGIN;"; cat /tmp/sq_neon.sql; echo "COMMIT;" ) > /tmp/sq_neon_tx.sql
  psql "$DU" -v ON_ERROR_STOP=1 -q -f /tmp/sq_neon_tx.sql 2>&1 | grep -v -i warning || true
  ( echo "BEGIN;"; cat /tmp/sq_vps.sql; echo "COMMIT;" ) > /tmp/sq_vps_tx.sql
  scp -q /tmp/sq_vps_tx.sql meduza-server-cf:/var/tmp/sq_vps_tx.sql
  $SSH 'chmod 644 /var/tmp/sq_vps_tx.sql; sudo -n -u postgres psql -v ON_ERROR_STOP=1 -q -d meduza -f /var/tmp/sq_vps_tx.sql; rm -f /var/tmp/sq_vps_tx.sql'
  echo APPLICATO
fi
