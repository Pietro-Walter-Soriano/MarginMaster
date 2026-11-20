#!/usr/bin/env bash
# MarginMaster — copia FUORI SEDE dei backup del VPS, eseguita dal Pi (un backup sullo stesso disco non salva dal disco).
# Scarica i dump nuovi in ~/backup-marginmaster/ (fuori da git), tiene 30 giorni, verifica che ogni dump si legga.
# I dump restano di root sul VPS (0600): si leggono con sudo, nessun permesso viene allargato.
set -euo pipefail
DEST="${MM_BACKUP_DIR:-$HOME/backup-marginmaster}"; HOST="${MM_HOST:-meduza-server}"
mkdir -p "$DEST"; chmod 700 "$DEST"; umask 077
ssh -o BatchMode=yes "$HOST" "sudo find /var/backups/marginmaster -maxdepth 1 -name '*.dump' -printf '%f\n'" | while read -r b; do
  [ -s "$DEST/$b" ] && continue
  ssh -n -o BatchMode=yes "$HOST" "sudo cat /var/backups/marginmaster/$b" > "$DEST/$b.tmp" && mv "$DEST/$b.tmp" "$DEST/$b"
  echo "scaricato $b"
done
n=0; for f in "$DEST"/*.dump; do pg_restore -l "$f" >/dev/null || { echo "ERRORE: $f non si legge"; exit 1; }; n=$((n+1)); done
find "$DEST" -name '*.dump' -mtime +30 -delete
echo "$n dump nel posto fuori sede, tutti leggibili"; ls -lh "$DEST" | tail -4
