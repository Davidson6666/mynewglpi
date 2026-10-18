// Customer portal rules (docs/etapa-4.md). Limits approved by David on 2026-10-16.
import type { StatusChamado, TipoEventoChamado, Urgencia } from './chamados.js';

export const STATUS_VERIFICACAO_ANEXO = ['pendente', 'aprovado', 'bloqueado'] as const;
export type StatusVerificacaoAnexo = (typeof STATUS_VERIFICACAO_ANEXO)[number];

/** Accepted attachment types, detected from the file content (never from the extension). */
export const TIPOS_MIME_ANEXO = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;
export type TipoMimeAnexo = (typeof TIPOS_MIME_ANEXO)[number];

export const MB = 1024 * 1024;
/** Mirrored by the chamado_anexos trigger in the database. */
export const LIMITES_ANEXO = {
  bytesPorArquivo: 10 * MB,
  bytesPorChamado: 25 * MB,
  arquivosPorChamado: 5,
} as const;

/** Tickets a customer user may open per rolling hour (enforced by the database). */
export const LIMITE_CHAMADOS_POR_HORA = 20;

export const TIPOS_SOLICITACAO_LGPD = ['copia', 'exclusao'] as const;
export type TipoSolicitacaoLgpd = (typeof TIPOS_SOLICITACAO_LGPD)[number];
// aberta = "Recebido", em_andamento = "Em análise", concluida = "Concluído" and recusada = "Recusado"
// (with a reason the person can read; only used when a retention duty applies). Step 13.
export const STATUS_SOLICITACAO_LGPD = ['aberta', 'em_andamento', 'concluida', 'recusada'] as const;
export type StatusSolicitacaoLgpd = (typeof STATUS_SOLICITACAO_LGPD)[number];

/**
 * Ticket events a customer user may read (timeline in customer language). Everything else
 * (assignment, SLA, escalation, sessions, corrections) is internal. Mirrored by the
 * chamado_eventos RLS policy.
 */
export const EVENTOS_VISIVEIS_CLIENTE = [
  'aberto',
  'status_alterado',
  'resolvido',
  'confirmado',
  'fechado_automaticamente',
  'reaberto',
  'reaberto_como_novo',
] as const satisfies readonly TipoEventoChamado[];

/** Events a customer user may write (through the portal actions). */
export const EVENTOS_GRAVADOS_PELO_CLIENTE = [
  'confirmado',
  'reaberto',
  'reaberto_como_novo',
] as const satisfies readonly TipoEventoChamado[];

/** First-response deadline shown to the customer, as on the store website. */
export const PRAZO_PRIMEIRO_ATENDIMENTO_TEXTO: Record<Urgencia, string> = {
  critica: '1 hora',
  alta: '4 horas',
  media: '8 horas',
  baixa: '24 horas',
};

/** Customer-facing status text (the internal names never reach the customer). */
export function statusParaCliente(
  status: StatusChamado,
  extra: { tecnico?: string | null; visitaEm?: string | null } = {},
): string {
  switch (status) {
    case 'aberto':
      return 'Recebido, aguardando atendimento';
    case 'em_atendimento':
      return extra.tecnico ? `Sendo atendido por ${extra.tecnico}` : 'Em atendimento';
    case 'aguardando_cliente':
      return 'Precisamos de uma resposta sua';
    case 'aguardando_peca':
      return 'Aguardando peça';
    case 'visita_agendada':
      return extra.visitaEm ? `Visita marcada para ${extra.visitaEm}` : 'Visita marcada';
    case 'resolvido':
      return 'Resolvido. Confirme se está funcionando';
    case 'fechado':
      return 'Encerrado';
  }
}

/**
 * Why an upload was refused. Recorded in the audit (`anexo_recusado`, key `motivo`) and
 * mapped to pt-BR messages in the API. Mirrors MotivoRecusa in apps/api/src/anexos/preparar.ts
 * (a test keeps them in sync).
 */
export const MOTIVOS_RECUSA_ANEXO = [
  'anexo_grande_demais',
  'anexo_vazio',
  'tipo_nao_permitido',
  'imagem_invalida',
  'pdf_criptografado',
  'pdf_javascript',
  'pdf_acao_automatica',
  'pdf_arquivo_embutido',
  'pdf_formulario',
  'pdf_nao_inspecionavel',
  'pdf_metadados',
] as const;
