// Tickets: controlled values and the single source of valid status transitions
// (docs/etapa-3.md). The database trigger mirrors TRANSICOES; a test keeps them in sync.

export const URGENCIAS = ['critica', 'alta', 'media', 'baixa'] as const;
export type Urgencia = (typeof URGENCIAS)[number];

/** Names used on the store website (the database values never change). */
export const ROTULO_URGENCIA: Record<Urgencia, string> = {
  critica: 'Crítico',
  alta: 'Alto',
  media: 'Normal',
  baixa: 'Baixo',
};

export const STATUS_CHAMADO = [
  'aberto',
  'em_atendimento',
  'aguardando_cliente',
  'aguardando_peca',
  'visita_agendada',
  'resolvido',
  'fechado',
] as const;
export type StatusChamado = (typeof STATUS_CHAMADO)[number];

export const ROTULO_STATUS: Record<StatusChamado, string> = {
  aberto: 'Aberto',
  em_atendimento: 'Em atendimento',
  aguardando_cliente: 'Aguardando cliente',
  aguardando_peca: 'Aguardando peça',
  visita_agendada: 'Visita agendada',
  resolvido: 'Resolvido',
  fechado: 'Fechado',
};

/** Statuses that pause the resolution clock. */
export const STATUS_PAUSA = ['aguardando_cliente', 'aguardando_peca', 'visita_agendada'] as const;
export type StatusPausa = (typeof STATUS_PAUSA)[number];

export function emPausa(s: StatusChamado): s is StatusPausa {
  return (STATUS_PAUSA as readonly string[]).includes(s);
}

/** Open = remote sessions and work are allowed. */
export function chamadoAberto(s: StatusChamado): boolean {
  return s !== 'resolvido' && s !== 'fechado';
}

const ATIVOS: StatusChamado[] = ['em_atendimento', ...STATUS_PAUSA, 'resolvido'];

/**
 * Valid transitions (docs/etapa-4.md, approved 2026-10-17). Reopening keeps the technician:
 * - `resolvido` -> `em_atendimento` (needs a technician) or `aberto` (no technician);
 * - `fechado` -> `aberto` only, and only within 7 calendar days of closing (database trigger).
 * `fechado` -> `em_atendimento` stays forbidden (criterion 3 of docs/etapa-3.md).
 */
export const TRANSICOES: Record<StatusChamado, readonly StatusChamado[]> = {
  aberto: ATIVOS,
  em_atendimento: ATIVOS.filter((s) => s !== 'em_atendimento'),
  aguardando_cliente: ATIVOS.filter((s) => s !== 'aguardando_cliente'),
  aguardando_peca: ATIVOS.filter((s) => s !== 'aguardando_peca'),
  visita_agendada: ATIVOS.filter((s) => s !== 'visita_agendada'),
  resolvido: ['fechado', 'em_atendimento', 'aberto'],
  fechado: ['aberto'],
};

export function transicaoValida(de: StatusChamado, para: StatusChamado): boolean {
  return TRANSICOES[de].includes(para);
}

/** Days after closing in which a ticket reopens with the same technician. */
export const DIAS_REABERTURA = 7;

export const TIPOS_EVENTO_CHAMADO = [
  'aberto',
  'status_alterado',
  'assumido',
  'atribuido',
  'urgencia_confirmada',
  'urgencia_alterada',
  'primeiro_atendimento',
  'comentario',
  'visita_registrada',
  'sessao_iniciada',
  'sessao_encerrada',
  'modo_acesso_alterado',
  'resolvido',
  'confirmado',
  'fechado_automaticamente',
  'reaberto',
  'reaberto_como_novo',
  'sla_alerta',
  'sla_estourado',
  'escalonado',
  'correcao',
] as const;
export type TipoEventoChamado = (typeof TIPOS_EVENTO_CHAMADO)[number];

/** What each ticket event is called on the screens of the team (the ticket timeline and the manager dashboard). */
export const ROTULO_EVENTO_CHAMADO: Record<TipoEventoChamado, string> = {
  aberto: 'Chamado aberto',
  status_alterado: 'Status alterado',
  assumido: 'Chamado assumido',
  atribuido: 'Chamado atribuído',
  urgencia_confirmada: 'Urgência confirmada',
  urgencia_alterada: 'Urgência alterada',
  primeiro_atendimento: 'Primeiro atendimento',
  comentario: 'Comentário',
  visita_registrada: 'Visita',
  sessao_iniciada: 'Conexão remota iniciada',
  sessao_encerrada: 'Conexão remota encerrada',
  modo_acesso_alterado: 'Modo de acesso diferente do padrão',
  resolvido: 'Marcado como resolvido',
  confirmado: 'Solução confirmada',
  fechado_automaticamente: 'Fechado automaticamente',
  reaberto: 'Reaberto',
  reaberto_como_novo: 'Reaberto como chamado novo',
  sla_alerta: 'Alerta de prazo',
  sla_estourado: 'Prazo estourado',
  escalonado: 'Escalonado ao gestor',
  correcao: 'Correção',
};

export const MODOS_ACESSO = ['com_confirmacao', 'nao_atendido'] as const;
export type ModoAcesso = (typeof MODOS_ACESSO)[number];
export const ROTULO_MODO_ACESSO: Record<ModoAcesso, string> = {
  com_confirmacao: 'Com confirmação de quem está na máquina',
  nao_atendido: 'Sem confirmação (acesso não atendido)',
};

export const RESULTADOS_SESSAO = ['tentativa', 'concluida', 'cancelada', 'nao_conectou'] as const;
export type ResultadoSessao = (typeof RESULTADOS_SESSAO)[number];
export const RESULTADOS_ENCERRAMENTO = ['concluida', 'cancelada', 'nao_conectou'] as const;
export const ROTULO_RESULTADO_SESSAO: Record<ResultadoSessao, string> = {
  tentativa: 'Em andamento',
  concluida: 'Concluída',
  cancelada: 'Cancelada',
  nao_conectou: 'Não conectou',
};

export const CANAIS_NOTIFICACAO = ['painel', 'telegram', 'email', 'push', 'whatsapp'] as const;
export const TIPOS_NOTIFICACAO = [
  'chamado_novo',
  'chamado_critico',
  'sla_alerta',
  'sla_estourado',
  'escalonamento',
  'comentario',
  'atribuido',
  'envio_falhou',
  // Stage 4
  'status_alterado',
  'reaberto',
  'solicitacao_lgpd',
  // Health (2026-11-05): a disk about to fail; the reference is the machine, not a ticket.
  'disco_falhando',
] as const;
export type TipoNotificacao = (typeof TIPOS_NOTIFICACAO)[number];
// 'cancelada': a customer e-mail that was not sent because the person turned it off (or was
// deactivated) before delivery. Stage 4, step 11.
export const STATUS_NOTIFICACAO = ['pendente', 'enviada', 'falhou', 'cancelada'] as const;

export const CONTAGENS_SLA = ['corrido', 'expediente'] as const;
export type ContagemSla = (typeof CONTAGENS_SLA)[number];
export const TIPOS_FERIADO = ['fechado', 'horario_reduzido'] as const;
export type TipoFeriado = (typeof TIPOS_FERIADO)[number];

/** Number shown to people: customer code + per-customer sequence (e.g. HOSP-EX-12). */
export function numeroExibido(codigoCliente: string, numero: number): string {
  return `${codigoCliente}-${numero}`;
}

/** Default SLA (docs/etapa-3.md): first response in calendar time; resolution per policy. */
export const SLA_PADRAO: Record<
  Urgencia,
  {
    respostaMin: number;
    resolucaoMin: number;
    contagem: ContagemSla;
    alertaPercentual: number;
    escalarSemResponsavelMin: number | null;
  }
> = {
  critica: {
    respostaMin: 60,
    resolucaoMin: 240,
    contagem: 'corrido',
    alertaPercentual: 80,
    escalarSemResponsavelMin: 10,
  },
  alta: {
    respostaMin: 240,
    resolucaoMin: 480,
    contagem: 'expediente',
    alertaPercentual: 80,
    escalarSemResponsavelMin: null,
  },
  media: {
    respostaMin: 480,
    resolucaoMin: 1440,
    contagem: 'expediente',
    alertaPercentual: 80,
    escalarSemResponsavelMin: null,
  },
  baixa: {
    respostaMin: 1440,
    resolucaoMin: 2400,
    contagem: 'expediente',
    alertaPercentual: 80,
    escalarSemResponsavelMin: null,
  },
};

/** Auto-close after resolution without confirmation: 24 business hours (3 business days). */
export const FECHAMENTO_AUTOMATICO_MIN_EXPEDIENTE = 24 * 60;
