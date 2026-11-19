#!/usr/bin/env bash
# Quick check that the system answers and is safe by default. Without argument it reads SITE_ADDRESS from the .env; with one it
# checks that address (for example http://localhost:8080 on a development machine).
set -uo pipefail
cd "$(dirname "$0")/.."
if [ -n "${1:-}" ]; then
  base="$1"
else
  set -a; . ./.env; set +a
  case "$SITE_ADDRESS" in
    # Behind the Cloudflare Tunnel (SITE_ADDRESS=http://:80) the port is not published on the server, so the check goes through the
    # public address: Cloudflare, the tunnel, Caddy and the API, the same path that the people use.
    http://*) base="${APP_URL:?APP_URL nao definida no .env}" ;;
    *) base="https://$SITE_ADDRESS" ;;
  esac
fi
falhou=0
confere() { if [ "$2" = "ok" ]; then echo "  OK      $1"; else echo "  FALHOU  $1 ($2)"; falhou=1; fi; }
codigo() { curl -sk --max-time 20 -o /dev/null -w '%{http_code}' "$@"; }
for _ in $(seq 1 40); do
  [ "$(codigo "$base/api/saude")" = "200" ] && break
  sleep 2
done
[ "$(codigo "$base/api/saude")" = "200" ] && confere "a API responde (/api/saude)" ok || confere "a API responde (/api/saude)" "sem 200"
[ "$(codigo "$base/")" = "200" ] && confere "a tela inicial abre" ok || confere "a tela inicial abre" "sem 200"
[ "$(codigo "$base/entrar")" = "200" ] && confere "uma rota da tela (/entrar) abre" ok || confere "uma rota da tela (/entrar) abre" "sem 200"
cab="$(curl -skI --max-time 20 "$base/")"
for h in content-security-policy strict-transport-security x-content-type-options x-frame-options referrer-policy; do
  if echo "$cab" | grep -qi "^$h:"; then confere "cabecalho $h" ok; else confere "cabecalho $h" "ausente"; fi
done
[ "$(codigo "$base/cabecalhos.caddy")" = "404" ] && confere "arquivos internos do build nao ficam publicos" ok || confere "arquivos internos do build nao ficam publicos" "abre"
[ "$(codigo "$base/api/agente/eu")" = "401" ] && confere "rota do agente exige credencial (401)" ok || confere "rota do agente exige credencial (401)" "nao deu 401"
[ "$(codigo "$base/api/maquinas")" = "401" ] && confere "rota da equipe exige login (401)" ok || confere "rota da equipe exige login (401)" "nao deu 401"
if [ $falhou -eq 0 ]; then echo "Tudo certo."; else echo "HOUVE FALHA: veja acima."; exit 1; fi
