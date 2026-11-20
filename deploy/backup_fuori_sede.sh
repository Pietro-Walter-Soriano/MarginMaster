#!/usr/bin/env bash
# MarginMaster — copia FUORI SEDE dei backup del VPS, eseguita dal Pi (un backup sullo stesso disco non salva dal disco).
# Scarica i dump nuovi in ~/backup-marginmaster/ (fuori da git) e tiene 30 giorni. Verifica che ogni dump si legga.
set -euo pipefail
DEST="${MM_BACKUP_DIR:-$HOME/backup-marginmaster}"; HOST="${MM_HOST:-meduza-server}"
mkdir -p "$DEST"; chmod 700 "$DEST"
ssh -o BatchMode=yes "$HOST" "sudo chmod 0644 /var/backups/marginmaster/*.dump 2>/dev/null; ls -1 /var/backups/marginmaster/*.dump" | while read -r f; do
  b="$(basename "$f")"
  [ -s "$DEST/$b" ] || { scp -q -o BatchMode=yes "$HOST:$f" "$DEST/$b.tmp" && mv "$DEST/$b.tmp" "$DEST/$b"; echo "scaricato $b"; }
done
for f in "$DEST"/*.dump; do pg_restore -l "$f" >/dev/null || { echo "ERRORE: $f non si legge"; exit 1; }; done
find "$DEST" -name '*.dump' -mtime +30 -delete
ls -lh "$DEST" | tail -4
