#!/usr/bin/env bash
# Creates the FIRST administrator (once, after the first start). It prints a single-use link where the admin sets the password;
# MFA is enrolled at the first login. No password is created or shown here.
#   scripts/primeiro-admin.sh admin@exemplo.com.br "Nome do Admin"
set -euo pipefail
cd "$(dirname "$0")/.."
email="${1:?uso: scripts/primeiro-admin.sh <e-mail> \"<nome>\"}"
nome="${2:-Administrador}"
set -a; . ./.env; set +a
docker compose run --rm --no-deps \
  -e DATABASE_OWNER_URL="postgres://glpi_owner:${GLPI_OWNER_PASSWORD}@postgres:5432/glpi" \
  -e DATABASE_URL="postgres://glpi_app:${GLPI_APP_PASSWORD}@postgres:5432/glpi" \
  -e DATABASE_SISTEMA_URL="postgres://glpi_sistema:${GLPI_SISTEMA_PASSWORD}@postgres:5432/glpi" \
  api node dist/db/seed.js "$email" "$nome"
