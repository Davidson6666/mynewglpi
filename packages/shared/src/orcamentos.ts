import { z } from 'zod';
import { LOTE_MAXIMO_MAQUINAS } from './acoes-remotas.js';

// The upgrade quote of machines (David, 2026-11-05; docs/superpowers/specs/2026-11-05-nota-e-orcamento-design.md). Internal to the
// team, kept in the system, printed as a PDF for the customer. Money is in integer cents. A quote can only be edited as a draft.

export const STATUS_ORCAMENTO = ['rascunho', 'enviado', 'aprovado', 'recusado'] as const;
export type StatusOrcamento = (typeof STATUS_ORCAMENTO)[number];

export const ROTULO_STATUS_ORCAMENTO: Record<StatusOrcamento, string> = {
  rascunho: 'Rascunho',
  enviado: 'Enviado ao cliente',
  aprovado: 'Aprovado',
  recusado: 'Recusado',
};

export const VALIDADE_ORCAMENTO_PADRAO_DIAS = 15;
export const ITENS_POR_ORCAMENTO_MAXIMO = 200;

export const criarOrcamentoSchema = z
  .object({
    clienteId: z.uuid(),
    maquinaIds: z
      .array(z.uuid())
      .min(1, 'Escolha ao menos uma máquina.')
      .max(LOTE_MAXIMO_MAQUINAS, 'Escolha no máximo 100 máquinas por orçamento.')
      .refine((ids) => new Set(ids).size === ids.length, 'Há máquinas repetidas.'),
    validadeDias: z.number().int().min(1).max(90).default(VALIDADE_ORCAMENTO_PADRAO_DIAS),
  })
  .strict();
export type CriarOrcamento = z.input<typeof criarOrcamentoSchema>;

export const itemDoOrcamentoSchema = z
  .object({
    maquinaId: z.uuid().nullable().optional(),
    descricao: z.string().trim().min(1, 'Descreva o item.').max(300, 'Use no máximo 300 letras.'),
    quantidade: z.number().int('Use um número inteiro.').min(1).max(999),
    valorUnitarioCentavos: z.number().int().min(0).max(100_000_000),
  })
  .strict();

export const alterarOrcamentoSchema = z
  .object({
    observacoes: z.string().max(2000).nullable().optional(),
    validadeDias: z.number().int().min(1).max(90).optional(),
    itens: z.array(itemDoOrcamentoSchema).max(ITENS_POR_ORCAMENTO_MAXIMO),
  })
  .strict();
export type AlterarOrcamento = z.infer<typeof alterarOrcamentoSchema>;

export const mudarStatusOrcamentoSchema = z.object({ status: z.enum(STATUS_ORCAMENTO) }).strict();

export interface ItemDoOrcamento {
  id: string;
  maquinaId: string | null;
  maquinaNome: string | null;
  posicao: number;
  descricao: string;
  quantidade: number;
  valorUnitarioCentavos: number;
}

export interface Orcamento {
  id: string;
  clienteId: string;
  clienteNome: string;
  numero: number;
  status: StatusOrcamento;
  validadeAte: string;
  observacoes: string | null;
  totalCentavos: number;
  criadoPor: string | null;
  criadoEm: string;
  alteradoEm: string;
  itens: ItemDoOrcamento[];
}

export interface OrcamentoResumo {
  id: string;
  numero: number;
  status: StatusOrcamento;
  totalCentavos: number;
  validadeAte: string;
  criadoEm: string;
  criadoPor: string | null;
  quantidadeItens: number;
}

/** R$ 1.234,56 */
export function formatarCentavos(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
