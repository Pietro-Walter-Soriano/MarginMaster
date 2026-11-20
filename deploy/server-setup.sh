#!/usr/bin/env bash
# MarginMaster — preparazione del server (idempotente). Da eseguire UNA volta come root sul VPS:
#   sudo bash server-setup.sh
set -euo pipefail
id marginmaster >/dev/null 2>&1 || useradd --system --home /opt/marginmaster --shell /usr/sbin/nologin marginmaster
install -d -o root -g marginmaster -m 0750 /etc/marginmaster
install -d -o ubuntu -g marginmaster -m 0755 /opt/marginmaster /opt/marginmaster/releases
install -d -o root -g root -m 0750 /var/backups/marginmaster
install -d -o caddy -g caddy -m 0755 /var/log/caddy 2>/dev/null || install -d -m 0755 /var/log/caddy
[ -f /etc/marginmaster/env ] || { install -o root -g marginmaster -m 0640 /dev/null /etc/marginmaster/env; }
[ -f /etc/marginmaster/caddy.env ] || install -o root -g caddy -m 0640 /dev/null /etc/marginmaster/caddy.env
echo "server pronto"
