// Infrastructure conditions for attachments (David, 2026-10-17): the storage port is bound to
// 127.0.0.1, S3 credentials are not in the versioned compose file, and upload stays off.
import { MOTIVOS_AUDITORIA_ANEXO_TESTE } from './helpers/motivos.js';
import { MOTIVOS_RECUSA_ANEXO } from '@glpi/shared';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MENSAGEM_RECUSA } from '../src/anexos/preparar.js';
import { EICAR } from '../src/anexos/scanner.js';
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

describe('what the "Situação atual" table of docs/etapa-4.md claims', () => {
  const pacotes = (p: string) => {
    const j = JSON.parse(readFileSync(raiz(p), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    return { ...j.dependencies, ...j.devDependencies };
  };

  it('does not install the presigner, pdf-lib or MinIO anywhere', () => {
    for (const p of [
      'package.json',
      'apps/api/package.json',
      'apps/web/package.json',
      'packages/shared/package.json',
    ]) {
      const nomes = Object.keys(pacotes(p));
      expect(
        nomes.filter((n) => /presigner|pdf-lib|minio/i.test(n)),
        p,
      ).toEqual([]);
    }
    expect(compose).not.toMatch(/minio/i);
  });

  it('pins the approved packages to exact versions', () => {
    const api = pacotes('apps/api/package.json');
    expect(api['@fastify/multipart']).toBe('10.1.2');
    expect(api['@aws-sdk/client-s3']).toBe('3.1146.0');
    expect(api.sharp).toBe('0.35.5');
  });

  it('no versioned file contains the EICAR test signature (it is built at run time)', () => {
    // The real signature is 68 characters; it is built at run time by the scanner module,
    // so no versioned file contains it as a literal.
    const eicar = EICAR;
    expect(eicar).toHaveLength(68);
    expect(eicar.startsWith('X5O!P%@AP[4')).toBe(true);
    const arquivos = execFileSync('git', ['ls-files', '-z'], { cwd: raiz(''), encoding: 'utf8' })
      .split('\0')
      .filter((f) => f && !/\.(png|ico|woff2?)$/.test(f));
    const com = arquivos.filter((f) => readFileSync(raiz(f), 'utf8').includes(eicar));
    expect(com).toEqual([]);
  });
});
