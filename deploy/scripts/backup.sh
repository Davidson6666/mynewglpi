#!/usr/bin/env bash
# Backup of the database (docs/hospedagem.md). Run from anywhere, by the daily timer. A copy is: pg_dump (custom format) ->
# encrypted with the passphrase of BACKUP_CHAVE -> uploaded to the private bucket (or kept in ./backups when BACKUP_BUCKET is empty).
# The file name has the date; the bucket keeps the old ones by its lifecycle rule. Exit code != 0 when anything fails.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
: "${BACKUP_CHAVE:?BACKUP_CHAVE nao definida no .env}"
[ -s "$BACKUP_CHAVE" ] || { echo "ERRO: arquivo da chave de backup ausente ou vazio: $BACKUP_CHAVE" >&2; exit 1; }
nome="glpi-$(date -u +%Y%m%dT%H%M%SZ).dump.enc"
mkdir -p backups
alvo="backups/$nome"
docker compose exec -T postgres pg_dump -U postgres -d glpi -Fc \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass "file:$BACKUP_CHAVE" > "$alvo"
[ -s "$alvo" ] || { echo "ERRO: a copia saiu vazia" >&2; rm -f "$alvo"; exit 1; }
if [ -n "${BACKUP_BUCKET:-}" ]; then
  aws s3 cp "$alvo" "s3://$BACKUP_BUCKET/banco/$nome" --only-show-errors --sse AES256
  # Only the last 3 copies stay on the disk of the server (the bucket keeps the rest).
  ls -1t backups/glpi-*.dump.enc | tail -n +4 | xargs -r rm -f
  echo "Copia enviada para s3://$BACKUP_BUCKET/banco/$nome ($(stat -c %s "$alvo") bytes)"
else
  echo "Copia guardada em $alvo ($(stat -c %s "$alvo") bytes). BACKUP_BUCKET vazio: nada saiu do servidor."
fi
