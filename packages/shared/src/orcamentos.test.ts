import { describe, expect, it } from 'vitest';
import {
  STATUS_ORCAMENTO,
  alterarOrcamentoSchema,
  criarOrcamentoSchema,
  mudarStatusOrcamentoSchema,
} from './orcamentos.js';
import { DEFINICAO_PERFIS, PERMISSOES } from './permissoes.js';
import { ACOES_AUDITORIA } from './auditoria.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('orçamento: o contrato', () => {
  it('criar: cliente e de 1 a 100 máquinas, validade de 1 a 90 dias (15 por padrão)', () => {
    const base = { clienteId: uuid(1), maquinaIds: [uuid(2)] };
    expect(criarOrcamentoSchema.parse(base).validadeDias).toBe(15);
    expect(criarOrcamentoSchema.safeParse({ ...base, maquinaIds: [] }).success).toBe(false);
    expect(
      criarOrcamentoSchema.safeParse({
        ...base,
        maquinaIds: Array.from({ length: 101 }, (_, i) => uuid(100 + i + 3)),
      }).success,
    ).toBe(false);
    expect(criarOrcamentoSchema.safeParse({ ...base, validadeDias: 91 }).success).toBe(false);
    expect(criarOrcamentoSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
  });

  it('alterar: itens com descrição, quantidade e valor em centavos, dentro dos limites', () => {
    const item = {
      maquinaId: null,
      descricao: 'SSD 240 GB',
      quantidade: 1,
      valorUnitarioCentavos: 19990,
    };
    expect(alterarOrcamentoSchema.safeParse({ itens: [item] }).success).toBe(true);
    expect(alterarOrcamentoSchema.safeParse({ itens: [] }).success).toBe(true);
    for (const ruim of [
      { ...item, descricao: '' },
      { ...item, descricao: 'x'.repeat(301) },
      { ...item, quantidade: 0 },
      { ...item, quantidade: 1000 },
      { ...item, quantidade: 1.5 },
      { ...item, valorUnitarioCentavos: -1 },
      { ...item, valorUnitarioCentavos: 199.9 },
      { ...item, outro: 1 },
    ]) {
      expect(
        alterarOrcamentoSchema.safeParse({ itens: [ruim] }).success,
        JSON.stringify(ruim),
      ).toBe(false);
    }
    expect(
      alterarOrcamentoSchema.safeParse({ itens: Array.from({ length: 201 }, () => item) }).success,
    ).toBe(false);
  });

  it('status: só os quatro do desenho', () => {
    expect(STATUS_ORCAMENTO).toEqual(['rascunho', 'enviado', 'aprovado', 'recusado']);
    expect(mudarStatusOrcamentoSchema.safeParse({ status: 'enviado' }).success).toBe(true);
    expect(mudarStatusOrcamentoSchema.safeParse({ status: 'pago' }).success).toBe(false);
  });

  it('permissão fazer_orcamentos: admin, gestor e técnico; o cliente do portal não', () => {
    expect(PERMISSOES).toContain('fazer_orcamentos');
    for (const p of ['admin', 'gestor', 'tecnico', 'tecnico_amplo'] as const)
      expect(DEFINICAO_PERFIS[p].permissoes, p).toContain('fazer_orcamentos');
    expect(DEFINICAO_PERFIS.cliente.permissoes).not.toContain('fazer_orcamentos');
  });

  it('auditoria: criar, alterar, mudar status e gerar o PDF', () => {
    for (const a of [
      'orcamento_criado',
      'orcamento_alterado',
      'orcamento_status_alterado',
      'orcamento_pdf_gerado',
    ])
      expect(ACOES_AUDITORIA).toContain(a);
  });
});
