// Infrastructure conditions for attachments (David, 2026-10-17): the storage port is bound to
// 127.0.0.1, S3 credentials are not in the versioned compose file, and upload stays off.
import { MOTIVOS_AUDITORIA_ANEXO_TESTE } from './helpers/motivos.js';
import { MOTIVOS_RECUSA_ANEXO } from '@glpi/shared';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MENSAGEM_RECUSA } from '../src/anexos/preparar.js';
import { gerarLink, lerLink, VALIDADE_LINK_MS } from '../src/anexos/link.js';

const raiz = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const compose = readFileSync(raiz('docker-compose.yml'), 'utf8');
const envExemplo = readFileSync(raiz('.env.example'), 'utf8');

describe('docker-compose (versioned)', () => {
  it('every published port is bound to 127.0.0.1, never 0.0.0.0', () => {
    const portas = [...compose.matchAll(/^\s*-\s*'?([^'\s]*:\d+:\d+)'?\s*$/gm)].map((m) => m[1]);
    expect(portas.length).toBeGreaterThanOrEqual(4);
    for (const p of portas) expect(p, p).toMatch(/^127\.0\.0\.1:/);
    expect(compose).not.toContain('0.0.0.0:');
  });

  it('S3 credentials come from .env and are escaped for the container shell', () => {
    expect(compose).toMatch(/S3_ACCESS_KEY_ID: \$\{S3_ACCESS_KEY_ID:\?set in \.env\}/);
    expect(compose).toMatch(/S3_SECRET_ACCESS_KEY: \$\{S3_SECRET_ACCESS_KEY:\?set in \.env\}/);
    expect(compose).toContain('"$$S3_ACCESS_KEY_ID" "$$S3_SECRET_ACCESS_KEY"');
  });

  it('pins the SeaweedFS image version (no latest)', () => {
    expect(compose).toMatch(/image: chrislusf\/seaweedfs:\d+\.\d+\s/);
    expect(compose).not.toMatch(/image: [^\s]+:latest/);
  });
});

describe('.env.example', () => {
  it('has upload off, no scanner and no S3 or link secret values', () => {
    const v = (k: string) => new RegExp(`^${k}=(.*)$`, 'm').exec(envExemplo)?.[1]?.trim();
    expect(v('ANEXOS_ENVIO_ATIVO')).toBe('false');
    expect(v('ANEXOS_SCANNER')).toBe('nenhum');
    for (const k of ['ANEXOS_LINK_SECRET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']) {
      expect(v(k), k).toBe('');
    }
  });
});

describe('refusal reasons', () => {
  it('every refusal message has an auditable reason code (and the reverse)', () => {
    expect(Object.keys(MENSAGEM_RECUSA).sort()).toEqual([...MOTIVOS_RECUSA_ANEXO].sort());
    expect(MOTIVOS_AUDITORIA_ANEXO_TESTE.length).toBeGreaterThan(0);
  });
});

describe('download link token', () => {
  const segredo = Buffer.alloc(32, 9);
  const dados = { anexoId: 'a', usuarioId: 'u', sessaoId: 's' };
  it('is valid for 5 minutes only', () => {
    const agora = 1_000_000;
    const { token } = gerarLink(dados, segredo, agora);
    expect(lerLink(token, segredo, agora + VALIDADE_LINK_MS - 1)).toMatchObject(dados);
    expect(lerLink(token, segredo, agora + VALIDADE_LINK_MS)).toBeNull();
    expect(VALIDADE_LINK_MS).toBe(5 * 60_000);
  });
  it('is refused with another secret', () => {
    const { token } = gerarLink(dados, segredo);
    expect(lerLink(token, Buffer.alloc(32, 1))).toBeNull();
  });
});
