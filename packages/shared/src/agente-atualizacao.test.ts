import { describe, expect, it } from 'vitest';
import {
  MOTIVOS_ATUALIZACAO,
  ROTULO_MOTIVO_ATUALIZACAO,
  compararVersoes,
  manifestoAgenteSchema,
  manifestoCanonico,
  resultadoAtualizacaoSchema,
} from './agente-atualizacao.js';

describe('atualização do agente: contrato', () => {
  const manifesto = {
    emitidoEm: '2026-10-24T12:00:00.000Z',
    plataforma: 'windows-amd64' as const,
    sha256: 'a'.repeat(64),
    tamanho: 1234,
    versao: '0.6.0',
  };

  it('o texto assinado tem as chaves em ordem alfabética e sem espaços', () => {
    expect(manifestoCanonico(manifesto)).toBe(
      `{"emitidoEm":"2026-10-24T12:00:00.000Z","plataforma":"windows-amd64","sha256":"${'a'.repeat(64)}","tamanho":1234,"versao":"0.6.0"}`,
    );
  });

  it('o manifesto é estrito: chave a mais, versão com texto, hash curto, tamanho zero ou outra plataforma são recusados', () => {
    expect(manifestoAgenteSchema.safeParse(manifesto).success).toBe(true);
    expect(manifestoAgenteSchema.safeParse({ ...manifesto, extra: 1 }).success).toBe(false);
    expect(manifestoAgenteSchema.safeParse({ ...manifesto, versao: '0.6.0-beta' }).success).toBe(false);
    expect(manifestoAgenteSchema.safeParse({ ...manifesto, versao: '01.6.0' }).success).toBe(false);
    expect(manifestoAgenteSchema.safeParse({ ...manifesto, sha256: 'abc' }).success).toBe(false);
    expect(manifestoAgenteSchema.safeParse({ ...manifesto, tamanho: 0 }).success).toBe(false);
    expect(manifestoAgenteSchema.safeParse({ ...manifesto, plataforma: 'linux-amd64' }).success).toBe(false);
  });

  it('compara versões por número, não por texto', () => {
    expect(compararVersoes('0.5.0', '0.6.0')).toBe(-1);
    expect(compararVersoes('0.10.0', '0.9.0')).toBe(1);
    expect(compararVersoes('1.0.0', '1.0.0')).toBe(0);
    expect(compararVersoes('0.5.0', '0.5.0-rc1')).toBeNull();
    expect(compararVersoes('x', '0.5.0')).toBeNull();
  });

  it('o resultado só aceita motivo da lista', () => {
    const ok = { versaoOrigem: '0.5.0', versaoAlvo: '0.6.0', resultado: 'recusada', motivo: 'hash_diferente' };
    expect(resultadoAtualizacaoSchema.safeParse(ok).success).toBe(true);
    expect(resultadoAtualizacaoSchema.safeParse({ ...ok, motivo: 'C:\\x\\y' }).success).toBe(false);
    expect(resultadoAtualizacaoSchema.safeParse({ ...ok, resultado: 'talvez' }).success).toBe(false);
  });

  it('todo motivo tem texto para a equipe', () => {
    for (const m of MOTIVOS_ATUALIZACAO) expect(ROTULO_MOTIVO_ATUALIZACAO[m].length).toBeGreaterThan(5);
  });
});
