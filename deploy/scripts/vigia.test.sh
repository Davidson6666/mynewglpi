#!/usr/bin/env bash
# Test of vigia.sh with fake docker, df and curl (no server, no network). Run: bash deploy/scripts/vigia.test.sh
set -uo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
FALHAS=0
ok() { echo "ok   - $1"; }
falha() { echo "FAIL - $1"; FALHAS=$((FALHAS + 1)); }

novo_cenario() {
  T="$(mktemp -d)"
  mkdir -p "$T/scripts" "$T/bin" "$T/backups"
  cp "$AQUI/vigia.sh" "$T/scripts/vigia.sh" 2>/dev/null || true
  printf 'TELEGRAM_BOT_TOKEN=123:SEGREDO-DO-BOT\nTELEGRAM_CHAT_ID=-100\nVIGIA_ENVIO_ATIVO=%s\n' "${ENVIO:-true}" > "$T/.env"
  touch "$T/backups/glpi-novo.dump.enc"
  # fake docker: `compose ps ...` lists FAKE_SERVICOS; `compose exec ... api ...` answers by FAKE_API
  cat > "$T/bin/docker" <<'E'
#!/usr/bin/env bash
case "$*" in
  *"ps --status running --services"*) printf '%s\n' ${FAKE_SERVICOS:-postgres api web tunnel} ;;
  *"exec"*) [ "${FAKE_API:-ok}" = ok ] ;;
esac
E
  cat > "$T/bin/df" <<'E'
#!/usr/bin/env bash
printf 'Use%%\n %s%%\n' "${FAKE_DISCO:-40}"
E
  cat > "$T/bin/curl" <<'E'
#!/usr/bin/env bash
echo "$*" >> "$FAKE_CURL_ARGS"
cat >> "$FAKE_CURL_STDIN"
printf '%s' "${FAKE_CURL_CODE:-200}"
E
  chmod +x "$T/bin/"*
  export FAKE_CURL_ARGS="$T/curl.args" FAKE_CURL_STDIN="$T/curl.stdin"
  : > "$FAKE_CURL_ARGS"; : > "$FAKE_CURL_STDIN"
}
roda() { (cd "$T" && PATH="$T/bin:$PATH" bash ./scripts/vigia.sh 2>&1); }
mensagens() { grep -c 'text=' "$FAKE_CURL_ARGS"; }

# 1. everything fine: silence
ENVIO=true; novo_cenario; saida="$(roda)"
[ "$(mensagens)" = 0 ] && [ -z "$saida" ] && ok "everything fine: no message, no output" || falha "everything fine should be silent ($(mensagens) msgs, out: $saida)"

# 2. a stopped service is told ONCE, then silent
novo_cenario; FAKE_SERVICOS="postgres web tunnel" roda >/dev/null; FAKE_SERVICOS="postgres web tunnel" roda >/dev/null
[ "$(mensagens)" = 1 ] && grep -qE 'o servi.{1,2}o api parou' "$FAKE_CURL_ARGS" && ok "stopped service: one message, not repeated" || falha "stopped service ($(mensagens) msgs)"

# 3. the API not answering
novo_cenario; FAKE_API=down roda >/dev/null
grep -qE 'a API n.{1,2}o responde' "$FAKE_CURL_ARGS" && ok "api not answering is told" || falha "api not answering"

# 4. disk at 85% is told, 84% is not
novo_cenario; FAKE_DISCO=85 roda >/dev/null
grep -q 'disco em 85%' "$FAKE_CURL_ARGS" && ok "disk 85% is told" || falha "disk 85%"
novo_cenario; FAKE_DISCO=84 roda >/dev/null
[ "$(mensagens)" = 0 ] && ok "disk 84% is silent" || falha "disk 84%"

# 5. backup older than 26 h, and no backup at all
novo_cenario; touch -d '27 hours ago' "$T/backups/glpi-novo.dump.enc"; roda >/dev/null
grep -q 'backup' "$FAKE_CURL_ARGS" && ok "backup of 27 h is told" || falha "backup 27 h"
novo_cenario; touch -d '25 hours ago' "$T/backups/glpi-novo.dump.enc"; roda >/dev/null
[ "$(mensagens)" = 0 ] && ok "backup of 25 h is silent" || falha "backup 25 h"
novo_cenario; rm -f "$T/backups/glpi-novo.dump.enc"; roda >/dev/null
grep -q 'backup' "$FAKE_CURL_ARGS" && ok "missing backup is told" || falha "missing backup"

# 6. back to normal is told once
novo_cenario; FAKE_DISCO=90 roda >/dev/null; FAKE_DISCO=50 roda >/dev/null; FAKE_DISCO=50 roda >/dev/null
[ "$(mensagens)" = 2 ] && grep -q 'voltou ao normal' "$FAKE_CURL_ARGS" && ok "back to normal: told once" || falha "back to normal ($(mensagens) msgs)"

# 7. the token never shows in the arguments of curl or in the output
novo_cenario; saida="$(FAKE_DISCO=90 roda)"
! grep -q 'SEGREDO-DO-BOT' "$FAKE_CURL_ARGS" && grep -q 'SEGREDO-DO-BOT' "$FAKE_CURL_STDIN" && ! echo "$saida" | grep -q 'SEGREDO-DO-BOT' \
  && ok "token only goes through stdin of curl" || falha "token leaked into arguments or output"

# 8. Telegram failing: not marked as told, so the next run tries again
novo_cenario; FAKE_CURL_CODE=502 FAKE_DISCO=90 roda >/dev/null; FAKE_CURL_CODE=200 FAKE_DISCO=90 roda >/dev/null
[ "$(mensagens)" = 2 ] && ok "failed send is tried again" || falha "failed send ($(mensagens) msgs)"

# 9. simulated mode: prints the text, calls nothing, and does not use the real state
ENVIO=false; novo_cenario; saida="$(FAKE_DISCO=90 roda)"
[ "$(mensagens)" = 0 ] && echo "$saida" | grep -q '\[simulado\].*disco em 90%' && ok "simulated mode prints and sends nothing" || falha "simulated mode (out: $saida)"
ENVIO=true; sed -i 's/VIGIA_ENVIO_ATIVO=false/VIGIA_ENVIO_ATIVO=true/' "$T/.env"; FAKE_DISCO=90 roda >/dev/null
[ "$(mensagens)" = 1 ] && ok "after turning it on, the known problem is told for real" || falha "switch to real ($(mensagens) msgs)"

echo; [ "$FALHAS" = 0 ] && echo "TODOS OS TESTES PASSARAM" || echo "$FALHAS FALHA(S)"
exit "$FALHAS"
