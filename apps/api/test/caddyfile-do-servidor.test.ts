// The Caddyfile of the store server (deploy/Caddyfile) behind the Cloudflare Tunnel (2026-11-20). Without this, Caddy only sees the address of
// the cloudflared container and the API takes EVERY machine and EVERY person as one address: the per-address limit (LIMITE_AGENTE_POR_MIN=120,
// the login lockout per IP, the audit) hits everybody at once. Found when the agent of a store machine got 429 on every action poll
// ("acoes_consulta_falhou tipo=outro") and a requested action was never delivered.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const caddyfile = readFileSync(new URL('../../../deploy/Caddyfile', import.meta.url), 'utf8');
const semComentarios = caddyfile
  .split('\n')
  .filter((l) => !l.trim().startsWith('#'))
  .join('\n');

describe('Caddyfile do servidor da loja', () => {
  it('a API recebe como único X-Forwarded-For o endereço que a Cloudflare viu', () => {
    expect(semComentarios).toMatch(
      /reverse_proxy api:3000 \{\s*header_up X-Forwarded-For \{http\.request\.header\.CF-Connecting-IP\}\s*\}/,
    );
  });

  it('o único caminho para o Caddy é o túnel: o compose não publica nenhuma porta', () => {
    const compose = readFileSync(new URL('../../../deploy/docker-compose.yml', import.meta.url), 'utf8');
    expect(compose).not.toMatch(/^\s+ports:/m);
  });
});
