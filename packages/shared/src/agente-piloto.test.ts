// The pilot release of the agent (docs/superpowers/specs/2026-12-03-liberacao-em-etapas-design.md): the input rules and the text of the
// automatic pause notice (counts, platform, version and a link only).
import { describe, expect, it } from 'vitest';
import { MAX_ALVOS_PILOTO, criarPilotoSchema, textoDaPausa } from './agente-piloto.js';

const UUID = '5b6f8c1e-0a7d-4c3e-9d4a-1f2e3a4b5c6d';
const alvo = (n: number) => ({ clienteId: UUID, maquinaId: n % 2 === 0 ? null : UUID });
const valido = { plataforma: 'windows-amd64', versaoId: UUID, alvos: [alvo(0)], motivo: 'testar nas máquinas da loja' };

describe('criarPilotoSchema', () => {
  it('accepts the maximum of targets, whole customers (maquinaId null) and single machines', () => {
    const alvos = Array.from({ length: MAX_ALVOS_PILOTO }, (_, i) => alvo(i));
    expect(criarPilotoSchema.safeParse({ ...valido, alvos }).success).toBe(true);
  });

  it('refuses no targets, one target too many, a short reason, an extra field and a bad version id', () => {
    expect(criarPilotoSchema.safeParse({ ...valido, alvos: [] }).success).toBe(false);
    expect(criarPilotoSchema.safeParse({ ...valido, alvos: Array.from({ length: MAX_ALVOS_PILOTO + 1 }, (_, i) => alvo(i)) }).success).toBe(false);
    expect(criarPilotoSchema.safeParse({ ...valido, motivo: 'ab' }).success).toBe(false);
    expect(criarPilotoSchema.safeParse({ ...valido, extra: 1 }).success).toBe(false);
    expect(criarPilotoSchema.safeParse({ ...valido, versaoId: 'nao-e-uuid' }).success).toBe(false);
  });

  it('refuses an unknown platform', () => {
    expect(criarPilotoSchema.safeParse({ ...valido, plataforma: 'linux' }).success).toBe(false);
  });
});

describe('textoDaPausa', () => {
  const base = { plataforma: 'windows-amd64', versao: '0.29.0', atualizaram: 5, semSinal: 3 };

  it('writes the pilot notice with counts, platform, version and link only', () => {
    expect(textoDaPausa({ ...base, tipo: 'piloto' }, 'https://x.test')).toBe(
      'Liberação do agente pausada: piloto 0.29.0 (windows-amd64): 3 de 5 máquinas que atualizaram ficaram sem sinal.\nhttps://x.test/configuracoes/agente',
    );
  });

  it('says "estável" for the stable version', () => {
    expect(textoDaPausa({ ...base, tipo: 'estavel' }, 'https://x.test')).toContain('pausada: estável 0.29.0');
  });
});
