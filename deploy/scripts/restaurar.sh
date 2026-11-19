#!/usr/bin/env bash
# Restores a backup into a SCRATCH database ("glpi_restauracao") so that a copy can be checked without touching the real one
# (docs/hospedagem.md: do this every month; a backup that was never restored is a hope, not a backup).
#   scripts/restaurar.sh <arquivo .dump.enc>              restores into glpi_restauracao and prints a few numbers
#   scripts/restaurar.sh <arquivo .dump.enc> --producao   DESTROYS the real database and puts the copy in its place (asks to type SIM)
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
arquivo="${1:?uso: scripts/restaurar.sh <arquivo .dump.enc> [--producao]}"
[ -s "$arquivo" ] || { echo "ERRO: arquivo nao encontrado: $arquivo" >&2; exit 1; }
[ -s "${BACKUP_CHAVE:?}" ] || { echo "ERRO: chave de backup ausente: $BACKUP_CHAVE" >&2; exit 1; }
psql_() { docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres "$@"; }
if [ "${2:-}" = "--producao" ]; then
  echo "ISTO APAGA O BANCO REAL ('glpi') e coloca a copia no lugar."
  read -r -p "Digite SIM em maiusculas para continuar: " resp
  [ "$resp" = "SIM" ] || { echo "Cancelado, nada foi alterado."; exit 1; }
  docker compose stop api web
  alvo=glpi
else
  alvo=glpi_restauracao
fi
psql_ -d postgres -c "DROP DATABASE IF EXISTS $alvo WITH (FORCE)"
psql_ -d postgres -c "CREATE DATABASE $alvo OWNER glpi_owner"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass "file:$BACKUP_CHAVE" -in "$arquivo" \
  | docker compose exec -T postgres pg_restore -U postgres -d "$alvo" --no-owner --role=glpi_owner --exit-on-error
echo "Restaurado em '$alvo'. Conferencia:"
psql_ -d "$alvo" -tAc "select 'clientes: ' || count(*) from clientes"
psql_ -d "$alvo" -tAc "select 'maquinas: ' || count(*) from maquinas"
psql_ -d "$alvo" -tAc "select 'migracoes: ' || count(*) from drizzle.__drizzle_migrations"
if [ "$alvo" = "glpi" ]; then
  docker compose up -d api web
  echo "Banco real restaurado e o sistema foi ligado de novo."
else
  echo "O banco real nao foi tocado. Para apagar o de teste: docker compose exec -T postgres psql -U postgres -d postgres -c 'DROP DATABASE glpi_restauracao'"
fi
