// The Windows tweaks, shared contract (docs/superpowers/plans/2026-11-19-ajustes-do-windows-fase-1.md, Task 5). The ids of this list and of
// the Go catalog are compared by the agent (apps/agente/internal/ajustes/paridade_test.go reads this package), the way the action codes are.
import { describe, expect, it } from 'vitest';
import { pedirAcaoRemotaSchema } from './acoes-remotas.js';
import { minutosSemResposta } from './acoes-remotas.js';
import {
  AJUSTES,
  AJUSTES_QUE_REINICIAM,
  AJUSTES_SEM_DESFAZER,
  CLASSE_AJUSTE,
  TEXTO_DO_RESULTADO_AJUSTE,
  EXPLICACAO_AJUSTE,
  ROTULO_AJUSTE,
  ehIdDeAjuste,
} from './ajustes.js';
import { DEFINICAO_PERFIS } from './permissoes.js';

describe('catálogo de ajustes', () => {
  it('todo ajuste tem rótulo, explicação e classe', () => {
    for (const id of AJUSTES) {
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

describe('ajustes sem desfazer, com reinício e tempo de espera', () => {
  it('o que remove é sempre avançado e nunca está na lista de reinício', () => {
    for (const id of AJUSTES_SEM_DESFAZER) {
      expect(CLASSE_AJUSTE[id], id).toBe('avancado');
      expect(AJUSTES_QUE_REINICIAM, id).not.toContain(id);
    }
    expect(AJUSTES_SEM_DESFAZER).toContain('onedrive_remover');
    expect(AJUSTES_SEM_DESFAZER.length).toBe(17);
  });

  it('todo ajuste sem desfazer diz na explicação que não tem desfazer', () => {
    for (const id of AJUSTES_SEM_DESFAZER) expect(EXPLICACAO_AJUSTE[id], id).toMatch(/NÃO TEM DESFAZER/);
    for (const id of AJUSTES) {
      if (!AJUSTES_SEM_DESFAZER.includes(id)) expect(EXPLICACAO_AJUSTE[id], id).not.toMatch(/NÃO TEM DESFAZER/);
    }
  });

  it('os códigos que o agente devolve têm frase', () => {
    for (const c of ['nao_se_aplica', 'protegido', 'fora_do_catalogo', 'sem_desfazer', 'pastas_no_onedrive', 'ajuste']) {
      expect(TEXTO_DO_RESULTADO_AJUSTE[c], c).toBeTruthy();
    }
  });

  it('aplicar e desfazer esperam 35 minutos (o banco usa o mesmo), a leitura 15', () => {
    expect(minutosSemResposta('ajuste_aplicar')).toBe(35);
    expect(minutosSemResposta('ajuste_desfazer')).toBe(35);
    expect(minutosSemResposta('ajuste_ler')).toBe(15);
  });
});
