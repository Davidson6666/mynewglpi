#!/usr/bin/env bash
# Puts a new version on the server (docs/hospedagem.md). Run on the server, after `git pull`.
# Order: backup first (so that a bad migration can be undone), then build and start (the migrations run before the API starts),
# then the smoke test. If the smoke test fails the script says so and exits with an error.
set -euo pipefail
cd "$(dirname "$0")/.."
if docker compose ps --status running --services 2>/dev/null | grep -q '^postgres$'; then
  ./scripts/backup.sh
else
  echo "Primeira subida: ainda nao ha banco para copiar."
fi
docker compose --env-file .env up -d --build
./scripts/smoke.sh
