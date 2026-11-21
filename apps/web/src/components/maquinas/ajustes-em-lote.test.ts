// The batch of the Windows tweaks (2026-11-21, docs/superpowers/specs/2026-11-21-tela-de-ajustes-como-o-christitus.md): the screen sends ONE
// request per marked tweak, in the order of the screen, and stops at the first failure. This is the pure part of that rule.
import { describe, expect, it } from 'vitest';
import { esperarResposta, sequenciaDoLote } from './ajustes-em-lote';

// The server takes ONE pending action per machine, so the batch waits for the answer of each request before the next one.
describe('esperarResposta', () => {
  const sem = async () => {};

  it('devolve o estado final assim que a ação termina, perguntando de novo enquanto está pendente', async () => {
    const estados = ['aguardando', 'em_execucao', 'concluida'] as const;
    let i = 0;
    const r = await esperarResposta(async () => estados[i++]!, { espera: sem, tentativas: 10 });
    expect(r).toBe('concluida');
    expect(i).toBe(3);
  });

  it('falha, recusa, expirada e sem resposta também encerram a espera', async () => {
    for (const e of ['falhou', 'recusada', 'expirada', 'sem_resposta'] as const) {
      expect(await esperarResposta(async () => e, { espera: sem, tentativas: 3 })).toBe(e);
    }
  });

  it('desiste depois do limite de tentativas e devolve null', async () => {
    let n = 0;
    const r = await esperarResposta(async () => (n++, 'aguardando' as const), { espera: sem, tentativas: 4 });
    expect(r).toBeNull();
    expect(n).toBe(4);
  });
});

describe('sequenciaDoLote', () => {
  it('monta um pedido por ajuste marcado, na ordem da tela', () => {
    expect(sequenciaDoLote(['wpbt_desligar', 'atividades_desligar'], 'ajuste_aplicar')).toEqual([
      { acao: 'ajuste_aplicar', alvo: 'wpbt_desligar' },
      { acao: 'ajuste_aplicar', alvo: 'atividades_desligar' },
    ]);
  });

  it('desfazer usa a mesma lista com a ação de desfazer', () => {
    expect(sequenciaDoLote(['indexacao_desligar'], 'ajuste_desfazer')).toEqual([
      { acao: 'ajuste_desfazer', alvo: 'indexacao_desligar' },
    ]);
  });

  it('nada marcado não monta pedido nenhum', () => {
    expect(sequenciaDoLote([], 'ajuste_aplicar')).toEqual([]);
  });

  it('repetido na seleção vira um pedido só', () => {
    expect(sequenciaDoLote(['wpbt_desligar', 'wpbt_desligar'], 'ajuste_aplicar')).toHaveLength(1);
  });
});
