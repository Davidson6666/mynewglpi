#!/usr/bin/env bash
# Puts a new version on the server (docs/hospedagem.md). Run on the server.
# Order: `git pull` (only a fast-forward: it refuses to merge, and the server has a read-only deploy key), backup first (so that a bad
# migration can be undone), then build and start (the migrations run before the API starts), then the smoke test. If the smoke test
# fails the script says so and exits with an error. Without a git folder (a copy made by hand) the pull step is skipped.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -d ../.git ]; then
  git -C .. pull --ff-only
fi
if docker compose ps --status running --services 2>/dev/null | grep -q '^postgres$'; then
  bash ./scripts/backup.sh
else
  echo "Primeira subida: ainda nao ha banco para copiar."
fi
docker compose --env-file .env up -d --build
bash ./scripts/smoke.sh
