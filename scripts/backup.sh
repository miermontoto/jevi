#!/bin/bash
# wrapper de backup de jevi sobre la herramienta compartida de la plataforma. fuera de ~/dev (syncthing): la db lleva
# datos de salud. rotación 4 recientes + 4 semanales = ninguna copia pasa de 28 días (lo que promete la privacidad)
# cron: 47 */6 * * * /home/mier/dev/jevi/scripts/backup.sh >> /home/mier/backups/jevi/backup.log 2>&1
# TODO: cifrar con age antes de dejar la copia en disco (plan §12); hasta entonces el destino es 0700

set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DEST=/home/mier/backups/jevi

mkdir -p "$DEST" && chmod 700 "$DEST"

exec "$REPO_DIR/platform/tooling/backup/backup-sqlite.sh" \
  --app jevi \
  --mode docker \
  --container jevi-jevi-1 \
  --db /app/data/jevi.db \
  --dest "$DEST"
