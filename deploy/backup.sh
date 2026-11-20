#!/usr/bin/env bash
# MarginMaster — backup notturno dei database (pg_dump, formato custom, compresso).
# Gira sul VPS da marginmaster-backup.timer. Tiene 14 giorni in /var/backups/marginmaster.
# La COPIA FUORI SEDE la fa il Pi (deploy/backup_fuori_sede.sh): un backup sullo stesso disco non salva dal disco.
set -euo pipefail
DEST=/var/backups/marginmaster
DATA="$(date +%Y%m%d-%H%M)"
umask 077
for db in meduza meduza_zmenu; do
  sudo -u postgres pg_dump -Fc -Z 6 "$db" > "$DEST/$db-$DATA.dump.tmp"
  # un dump che non si riesce a leggere non e' un backup
  sudo -u postgres pg_restore -l "$DEST/$db-$DATA.dump.tmp" >/dev/null
  mv "$DEST/$db-$DATA.dump.tmp" "$DEST/$db-$DATA.dump"
done
find "$DEST" -name '*.dump' -mtime +14 -delete
ls -1 "$DEST" | tail -4
