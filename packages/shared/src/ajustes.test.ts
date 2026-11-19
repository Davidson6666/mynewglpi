// The Windows tweaks, shared contract (docs/superpowers/plans/2026-11-19-ajustes-do-windows-fase-1.md, Task 5). The ids of this list and of
// the Go catalog are compared by the agent (apps/agente/internal/ajustes/paridade_test.go reads this package), the way the action codes are.
import { describe, expect, it } from 'vitest';
import { pedirAcaoRemotaSchema } from './acoes-remotas.js';
import {
  AJUSTES_FASE_1,
  CLASSE_AJUSTE,
  EXPLICACAO_AJUSTE,
  ROTULO_AJUSTE,
  ehIdDeAjuste,
} from './ajustes.js';
import { DEFINICAO_PERFIS } from './permissoes.js';

describe('catálogo de ajustes', () => {
  it('todo ajuste tem rótulo, explicação e classe', () => {
    for (const id of AJUSTES_FASE_1) {
      expect(ROTULO_AJUSTE[id].length).toBeGreaterThan(3);
      expect(EXPLICACAO_AJUSTE[id].length).toBeGreaterThan(20);
      expect(['essencial', 'avancado']).toContain(CLASSE_AJUSTE[id]);
    }
  });

  it('ehIdDeAjuste só aceita ids da lista', () => {
    expect(ehIdDeAjuste('indexacao_desligar')).toBe(true);
    for (const ruim of ['', 'bitlocker_desligar', 'INDEXACAO_DESLIGAR', 'indexacao_desligar ', 'a;b']) {
      expect(ehIdDeAjuste(ruim)).toBe(false);
    }
  });
});

describe('pedido de ação de ajuste', () => {
  it('ajuste_aplicar e ajuste_desfazer exigem um alvo da lista', () => {
    for (const acao of ['ajuste_aplicar', 'ajuste_desfazer'] as const) {
      expect(pedirAcaoRemotaSchema.safeParse({ acao, alvo: 'wpbt_desligar' }).success).toBe(true);
      for (const alvo of [undefined, '', 'bitlocker_desligar', 'SOFTWARE\\Policies', 'wpbt desligar']) {
        expect(pedirAcaoRemotaSchema.safeParse({ acao, alvo }).success).toBe(false);
      }
    }
  });

  it('ajuste_ler não aceita alvo', () => {
    expect(pedirAcaoRemotaSchema.safeParse({ acao: 'ajuste_ler' }).success).toBe(true);
    expect(pedirAcaoRemotaSchema.safeParse({ acao: 'ajuste_ler', alvo: 'wpbt_desligar' }).success).toBe(false);
  });
});

describe('permissão aplicar_ajustes', () => {
  it('é de admin e gestor, nunca do técnico nem do cliente', () => {
    expect(DEFINICAO_PERFIS.admin.permissoes).toContain('aplicar_ajustes');
    expect(DEFINICAO_PERFIS.gestor.permissoes).toContain('aplicar_ajustes');
    for (const p of ['tecnico', 'tecnico_amplo', 'cliente'] as const) {
      expect(DEFINICAO_PERFIS[p].permissoes).not.toContain('aplicar_ajustes');
    }
  });
});
