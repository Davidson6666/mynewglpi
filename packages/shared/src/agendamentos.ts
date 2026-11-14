import { z } from 'zod';
import { LOTE_MAXIMO_MAQUINAS, type AcaoRemota, type EstadoAcaoRemota } from './acoes-remotas.js';

// Scheduled and repeated actions (David, 2026-11-14; docs/superpowers/specs/2026-11-14-agendar-acoes-design.md): the server asks for an
// action on the machines of a customer at a time of the night or of the month, by the same rules the team uses on the screen. Only reading
// and repair actions can be scheduled, the ones that already go in a batch; never a restart, a rename, an uninstall, a service or the wallpaper.

export const ACOES_AGENDAVEIS = [
  'gerar_nfo',
  'correcao_rapida',
  'correcao_profunda',
  'windows_update_buscar',
  'medir_temperatura',
] as const satisfies readonly AcaoRemota[];
export type AcaoAgendavel = (typeof ACOES_AGENDAVEIS)[number];

export const REPETICOES = ['uma_vez', 'diaria', 'semanal', 'mensal'] as const;
export type Repeticao = (typeof REPETICOES)[number];
export const ROTULO_REPETICAO: Record<Repeticao, string> = {
  uma_vez: 'Uma vez',
  diaria: 'Todo dia',
  semanal: 'Toda semana',
  mensal: 'Todo mês',
};

export const ALVOS_DO_AGENDAMENTO = ['todas', 'selecionadas'] as const;
export type AlvoDoAgendamento = (typeof ALVOS_DO_AGENDAMENTO)[number];
export const ROTULO_ALVO_DO_AGENDAMENTO: Record<AlvoDoAgendamento, string> = {
  todas: 'Todas as máquinas do cliente',
  selecionadas: 'Só as máquinas escolhidas',
};

/** 0 is Sunday (the same count as `date_part('dow')` in the database). */
export const DIAS_DA_SEMANA = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
] as const;

/** How long, after the start time, each machine may still be asked (a machine that is off is tried again until the window closes). */
export const JANELA_PADRAO_HORAS = 8;
export const JANELA_MAXIMA_HORAS = 12;
/** The fixed time zone of the shop (the customers are in Brazil). */
export const FUSO_DO_AGENDAMENTO = 'America/Sao_Paulo';

function dataReal(texto: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
  if (!m) return false;
  const [a, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(a, mes - 1, dia));
  return d.getUTCFullYear() === a && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
}

export const criarAgendamentoSchema = z
  .object({
    nome: z
      .string()
      .trim()
      .max(100, 'Use no máximo 100 letras no nome.')
      .optional()
      .transform((v) => (v ? v : undefined)),
    acao: z.enum(ACOES_AGENDAVEIS, {
      message:
        'Só o arquivo msinfo32, as correções, a busca de atualizações e a temperatura podem ser agendados.',
    }),
    alvo: z.enum(ALVOS_DO_AGENDAMENTO),
    maquinaIds: z
      .array(z.uuid())
      .max(LOTE_MAXIMO_MAQUINAS, 'Escolha no máximo 100 máquinas.')
      .optional(),
    repeticao: z.enum(REPETICOES),
    /** Local time of the shop, HH:MM. */
    hora: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a hora no formato 22:00.'),
    /** Only for "uma vez": the day, aaaa-mm-dd. */
    dataInicial: z.string().optional(),
    diaDaSemana: z.number().int().min(0).max(6).optional(),
    /** 1 to 28, so every month has the day. */
    diaDoMes: z.number().int().min(1).max(28).optional(),
    janelaHoras: z.number().int().min(1).max(JANELA_MAXIMA_HORAS).default(JANELA_PADRAO_HORAS),
  })
  .strict()
  .superRefine((a, ctx) => {
    const erro = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (a.repeticao === 'uma_vez') {
      if (!a.dataInicial || !dataReal(a.dataInicial)) erro('dataInicial', 'Escolha o dia.');
    } else if (a.dataInicial !== undefined) {
      erro('dataInicial', 'A data só vale para "uma vez".');
    }
    if (a.repeticao === 'semanal') {
      if (a.diaDaSemana === undefined) erro('diaDaSemana', 'Escolha o dia da semana.');
    } else if (a.diaDaSemana !== undefined) {
      erro('diaDaSemana', 'O dia da semana só vale para "toda semana".');
    }
    if (a.repeticao === 'mensal') {
      if (a.diaDoMes === undefined) erro('diaDoMes', 'Escolha o dia do mês (de 1 a 28).');
    } else if (a.diaDoMes !== undefined) {
      erro('diaDoMes', 'O dia do mês só vale para "todo mês".');
    }
    if (a.alvo === 'selecionadas') {
      const ids = a.maquinaIds ?? [];
      if (ids.length === 0) erro('maquinaIds', 'Escolha ao menos uma máquina.');
      else if (new Set(ids).size !== ids.length) erro('maquinaIds', 'Há máquinas repetidas.');
    } else if (a.maquinaIds !== undefined) {
      erro('maquinaIds', 'A lista de máquinas só vale para "só as escolhidas".');
    }
  });
export type CriarAgendamento = z.input<typeof criarAgendamentoSchema>;

/** What happened to one machine in one occurrence (the final result of a "pedida" comes from its own action). */
export const RESULTADOS_EXECUCAO_AGENDADA = ['pedida', 'recusada', 'pulada'] as const;
export type ResultadoExecucaoAgendada = (typeof RESULTADOS_EXECUCAO_AGENDADA)[number];

export const ROTULO_MOTIVO_DA_EXECUCAO: Record<string, string> = {
  desligada: 'A máquina não ficou ligada na janela',
  pausado: 'O agendamento estava pausado',
  acoes_desligadas: 'As ações remotas estão desligadas para este cliente',
  sem_permissao: 'Quem criou o agendamento não pode mais pedir ações neste cliente',
  maquina_indisponivel: 'A máquina foi desativada ou aguarda aprovação',
  agente_legado: 'A máquina usa o agente legado',
  acao_invalida: 'A ação não é mais aceita',
  erro: 'O sistema não conseguiu pedir a ação',
};

/** How the last occurrence went (the result of each asked action comes from the action itself). */
export interface ResumoDaOcorrencia {
  previstaEm: string;
  fechada: boolean;
  total: number;
  concluidas: number;
  /** Asked and still waiting or running. */
  emAndamento: number;
  /** The action ended badly, was refused by the agent, expired or the agent did not answer. */
  falhas: number;
  /** Refused by the rules of the system (switch off, no permission...). */
  recusadas: number;
  /** Did not run in the window (the machine was off). */
  puladas: number;
}

export interface AgendamentoDoCliente {
  id: string;
  nome: string | null;
  acao: AcaoAgendavel;
  alvo: AlvoDoAgendamento;
  /** Only for "só as escolhidas". */
  maquinaIds: string[];
  repeticao: Repeticao;
  /** HH:MM, local time of the shop. */
  hora: string;
  dataInicial: string | null;
  diaDaSemana: number | null;
  diaDoMes: number | null;
  janelaHoras: number;
  ativo: boolean;
  /** "uma vez" that already ran: no next occurrence. */
  concluido: boolean;
  proximaEm: string | null;
  criadoPor: string | null;
  criadoEm: string;
  ultima: ResumoDaOcorrencia | null;
}

export interface ExecucaoDaOcorrencia {
  maquinaId: string;
  maquina: string | null;
  resultado: ResultadoExecucaoAgendada;
  motivo: string | null;
  /** Only for "pedida": how the action itself stands. */
  estado: EstadoAcaoRemota | null;
}

export interface OcorrenciaDoAgendamento {
  id: string;
  previstaEm: string;
  fechaEm: string;
  fechada: boolean;
  execucoes: ExecucaoDaOcorrencia[];
}

const ARTIGO_DO_DIA = [
  'Todo domingo',
  'Toda segunda-feira',
  'Toda terça-feira',
  'Toda quarta-feira',
  'Toda quinta-feira',
  'Toda sexta-feira',
  'Todo sábado',
];

/** "Todo dia, às 22:00", "Toda segunda-feira, às 08:30", "Todo dia 15 do mês, às 22:00", "Uma vez, em 01/12/2026, às 22:00". */
export function descreverQuando(a: {
  repeticao: Repeticao;
  hora: string;
  dataInicial: string | null;
  diaDaSemana: number | null;
  diaDoMes: number | null;
}): string {
  const as = `às ${a.hora}`;
  if (a.repeticao === 'diaria') return `Todo dia, ${as}`;
  if (a.repeticao === 'semanal')
    return `${ARTIGO_DO_DIA[a.diaDaSemana ?? 0] ?? 'Toda semana'}, ${as}`;
  if (a.repeticao === 'mensal') return `Todo dia ${a.diaDoMes ?? 1} do mês, ${as}`;
  const [ano, mes, dia] = (a.dataInicial ?? '').split('-');
  return `Uma vez, em ${dia}/${mes}/${ano}, ${as}`;
}
