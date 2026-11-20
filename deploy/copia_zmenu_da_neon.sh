#!/usr/bin/env bash
# MarginMaster — porta i dati ZMenu da Neon al database del server (D-276). Dal Pi. Ripetibile finche' il plugin della cassa
# scrive ancora su Vercel/Neon. SI RIFIUTA se il server ha righe piu' recenti di Neon (il plugin scrive gia' li').
# Il database vecchio del server resta come meduza_zmenu_old (si cancella a mano). Se qualcosa fallisce PRIMA dello scambio,
# il database in uso non viene toccato.
set -euo pipefail
cd "$(dirname "$0")/.."; HOST="${MM_HOST:-meduza-server}"; SSHO="ssh -o BatchMode=yes"
U=$(python3 -c "import re;m=re.search(r'^ZMENU_DATABASE_URL_UNPOOLED=[\"\']?(.*?)[\"\']?\$',open('.env.local').read(),re.M);print(m.group(1))")
Q="select count(*), coalesce(max(ricevuto)::text,'-') from zmenu_dato"
N=$(psql "$U" -At -F'|' -c "$Q"); S=$($SSHO "$HOST" "sudo -u postgres psql -d meduza_zmenu -At -F'|' -c \"$Q\"")
echo "Neon: $N | server: $S"
python3 - "$N" "$S" <<'PY'
import sys
n=sys.argv[1].split("|",1); s=sys.argv[2].split("|",1)
if s[1]!="-" and (n[1]=="-" or s[1]>n[1]): sys.exit("STOP: il server ha dati piu' recenti di Neon: il plugin scrive gia' sul server, non si sovrascrive")
PY
# 1) l'URL va in un file 600 sul server, 2) lo script remoto e' un file, non lo stdin
printf '%s\n' "$U" | $SSHO "$HOST" 'umask 077; cat > /var/tmp/.zm_url'
$SSHO "$HOST" 'cat > /var/tmp/zm_copia.sh' <<'REMOTE'
set -euo pipefail
U=$(cat /var/tmp/.zm_url); rm -f /var/tmp/.zm_url
D=$(mktemp -d /var/tmp/zm.XXXXXX); trap 'rm -rf "$D"' EXIT; chmod 755 "$D"
[ -d "$D" ] || { echo "mktemp fallita"; exit 1; }
pg_dump -Fc -Z 3 --no-owner --no-acl --exclude-schema=neon_auth -d "$U" -f "$D/z.dump"
pg_restore --no-owner --no-acl -f "$D/z.sql" "$D/z.dump"; sed -i -E '/SET \(pg_attver=[0-9]+\);$/d' "$D/z.sql"; chmod 644 "$D/z.sql"
[ -s "$D/z.sql" ] || { echo "dump vuoto: mi fermo, database in uso intatto"; exit 1; }
P="sudo -u postgres psql -q -v ON_ERROR_STOP=1"
$P -c "drop database if exists meduza_zn"; sudo -u postgres createdb -O meduza_owner meduza_zn
$P -d meduza_zn -c "set role meduza_owner" -1 -f "$D/z.sql" >/dev/null
NN=$(sudo -u postgres psql -d meduza_zn -Atc "select count(*) from zmenu_dato")
[ "$NN" -gt 0 ] || { echo "copia vuota: mi fermo, database in uso intatto"; sudo -u postgres dropdb meduza_zn; exit 1; }
$P -d meduza_zn -c "grant usage on schema public to meduza_app; grant select,insert,update,delete on all tables in schema public to meduza_app; grant usage,select,update on all sequences in schema public to meduza_app"
sudo systemctl stop marginmaster
$P -c "select pg_terminate_backend(pid) from pg_stat_activity where datname in ('meduza_zmenu','meduza_zn') and pid<>pg_backend_pid()" >/dev/null
$P -c "drop database if exists meduza_zmenu_old"; $P -c "alter database meduza_zmenu rename to meduza_zmenu_old"; $P -c "alter database meduza_zn rename to meduza_zmenu"
sudo systemctl start marginmaster; sleep 2; systemctl is-active marginmaster
sudo -u postgres psql -d meduza_zmenu -At -F'|' -c "select count(*), coalesce(max(ricevuto)::text,'-') from zmenu_dato"
REMOTE
$SSHO "$HOST" 'bash /var/tmp/zm_copia.sh; r=$?; rm -f /var/tmp/zm_copia.sh /var/tmp/.zm_url; exit $r'
