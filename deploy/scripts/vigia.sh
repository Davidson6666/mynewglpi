#!/usr/bin/env bash
# Watch of the store server (docs/vigias-e-alertas.md; docs/superpowers/specs/2026-11-28-operacao-da-frota-design.md, section 2).
# Run every 5 minutes by cron, on the server. It checks: each service of the compose running, the API answering inside the server, the disk
# under 85% and the newest backup less than 26 hours old. It tells the Telegram ONCE per problem and once when it is back to normal.
# The text carries no customer data. The token comes from the .env, goes to curl through stdin (so it never shows in `ps`) and is never printed.
# VIGIA_ENVIO_ATIVO=true in the .env sends for real; anything else only PRINTS the texts ("[simulado]") and keeps a separate state.
set -uo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a

SIMULAR=1
[ "${VIGIA_ENVIO_ATIVO:-false}" = "true" ] && SIMULAR=0
ESTADO=".vigia-estado"
[ "$SIMULAR" = 1 ] && ESTADO=".vigia-estado-simulado"
mkdir -p "$ESTADO"

LIMITE_DISCO=85
HORAS_BACKUP=26

# Sends one text. Returns 1 when it could not (the problem is then not marked as told and the next run tries again).
enviar() {
  if [ "$SIMULAR" = 1 ]; then
    echo "[simulado] $1"
    return 0
  fi
  local codigo
  codigo="$(printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "${TELEGRAM_BOT_TOKEN:-}" |
    curl -sS -m 10 -o /dev/null -w '%{http_code}' -K - \
      --data-urlencode "chat_id=${TELEGRAM_CHAT_ID:-}" --data-urlencode "text=$1" --data-urlencode "disable_web_page_preview=true")" || codigo="rede"
  [ "$codigo" = "200" ] && return 0
  echo "falha ao enviar o aviso (codigo $codigo)" >&2
  return 1
}

# avaliar <chave> <0 = bem | 1 = problema> <texto do problema> <o que voltou>
avaliar() {
  local arquivo="$ESTADO/$1"
  if [ "$2" = 0 ]; then
    if [ -e "$arquivo" ]; then
      enviar "Servidor da loja: voltou ao normal: $4." && rm -f "$arquivo"
    fi
  elif [ ! -e "$arquivo" ]; then
    enviar "Servidor da loja: $3" && : > "$arquivo"
  fi
  return 0
}

rodando="$(docker compose ps --status running --services 2>/dev/null)"
for servico in postgres api web tunnel; do
  if printf '%s\n' "$rodando" | grep -qx "$servico"; then ok=0; else ok=1; fi
  avaliar "servico_$servico" "$ok" "o serviço $servico parou." "o serviço $servico"
done

# The API is only asked when its service is up (otherwise the line above already told).
if printf '%s\n' "$rodando" | grep -qx api; then
  if docker compose exec -T api node -e "fetch('http://127.0.0.1:3000/api/saude').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then ok=0; else ok=1; fi
  avaliar api "$ok" "a API não responde." "a API"
fi

uso="$(df --output=pcent / | tail -1 | tr -dc '0-9')"
if [ -n "$uso" ] && [ "$uso" -ge "$LIMITE_DISCO" ]; then ok=1; else ok=0; fi
avaliar disco "$ok" "disco em ${uso}% (limite ${LIMITE_DISCO}%)." "o disco"

if find backups -maxdepth 1 -name 'glpi-*.dump.enc' -mmin "-$((HORAS_BACKUP * 60))" 2>/dev/null | grep -q .; then ok=0; else ok=1; fi
avaliar backup "$ok" "o último backup tem mais de ${HORAS_BACKUP} horas (ou não existe)." "o backup"
