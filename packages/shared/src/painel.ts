import { minutosDeExpedienteEntre, type Calendario, type Pausa } from './calendario.js';
import type { StatusChamado, TipoEventoChamado, Urgencia } from './chamados.js';
import type { EquipamentoNaLoja } from './equipamentos.js';

// Manager dashboard (stage 6, docs/etapa-6.md "Painel do gestor"). The numbers are made on the server; the screen only draws them.

/** A customer that declares almost everything as critical is highlighted: at least this many tickets in the month... */
export const SAUDE_MIN_CHAMADOS_PARA_DESTAQUE = 5;
/** ...and at least this share of them declared critical. */
export const SAUDE_PERCENTUAL_CRITICOS_PARA_DESTAQUE = 0.6;

/** A ticket paused for longer than this many hours is shown with an alert (configurable: PAUSA_ALERTA_HORAS). */
export const PAUSA_ALERTA_HORAS_PADRAO = 48;

/** Minutes of a ticket's life that count for the resolution time: business hours from opening to resolution, minus the business hours spent paused. */
export function minutosDeResolucao(
  abertoEm: Date,
  resolvidoEm: Date,
  pausas: readonly Pausa[],
  cal: Calendario,
): number {
  const total = minutosDeExpedienteEntre(abertoEm, resolvidoEm, cal);
  let pausado = 0;
  for (const p of pausas) {
    const de = new Date(Math.max(p.inicio.getTime(), abertoEm.getTime()));
    const ate = new Date(Math.min((p.fim ?? resolvidoEm).getTime(), resolvidoEm.getTime()));
    pausado += minutosDeExpedienteEntre(de, ate, cal);
  }
  return Math.max(0, total - pausado);
}

/** True when a customer marks (almost) everything as critical: enough tickets, and a high share of them critical. */
export function destacarPorCriticos(total: number, criticos: number): boolean {
  return (
    total >= SAUDE_MIN_CHAMADOS_PARA_DESTAQUE &&
    criticos / total >= SAUDE_PERCENTUAL_CRITICOS_PARA_DESTAQUE
  );
}

export interface IndicadoresDoPainel {
  /** Every ticket whose status is not "fechado" (as in docs/etapa-6.md). */
  abertos: number;
  /** Not resolved or closed, and nobody is responsible. */
  semResponsavel: number;
  /** Not resolved or closed, and past the deadline of the first attendance or of the resolution (a paused ticket has no resolution deadline). */
  atrasados: number;
  /** Resolved in the current month (Brasília time). */
  resolvidosNoMes: number;
}

export interface LinhaDaFilaGeral {
  id: string;
  numero: number;
  codigoCliente: string;
  cliente: string;
  titulo: string;
  /** The confirmed urgency when there is one, otherwise the declared one. */
  urgencia: Urgencia;
  status: StatusChamado;
  responsavel: string | null;
  abertoEm: string;
  /** Minutes since the opening while nobody attended it; null once the first attendance happened. */
  minutosSemAtendimento: number | null;
  atrasado: boolean;
}

export interface CargaDoTecnico {
  id: string;
  nome: string;
  abertos: number;
  atrasados: number;
  resolvidosNaSemana: number;
}

export interface SaudeDoCliente {
  clienteId: string;
  codigoCliente: string;
  cliente: string;
  /** Tickets opened in the month. */
  chamadosNoMes: number;
  resolvidosNoMes: number;
  /** Average resolution time in business minutes of the tickets resolved in the month; null when none. */
  minutosMediosDeResolucao: number | null;
  /** Tickets opened in the month that were reopened at least once. */
  reabertos: number;
  /** Declared urgency of the tickets opened in the month. */
  urgenciasDeclaradas: Record<Urgencia, number>;
  /** Marks almost everything as critical (see destacarPorCriticos). */
  destaqueCriticos: boolean;
}

export interface ChamadoEmPausa {
  id: string;
  numero: number;
  codigoCliente: string;
  cliente: string;
  titulo: string;
  status: StatusChamado;
  /** Minutes since the pause began. */
  minutosParado: number;
  acimaDoPrazo: boolean;
}

export interface AtividadeRecente {
  tipo: TipoEventoChamado;
  em: string;
  numero: number;
  codigoCliente: string;
  /** Name of the team user, or null for the system (scheduled jobs). */
  autor: string | null;
}

/** Knowledge base articles not reviewed for more than six months (docs/etapa-6.md): the warning for who is in charge. */
export interface ArtigosParaRevisar {
  total: number;
  /** The oldest first, at most five. */
  itens: { id: string; titulo: string; responsavel: string; ultimaRevisaoEm: string }[];
}

/** Pieces of customer equipment that came in and have not gone out ("em posse da loja"), the oldest first. */
export interface EquipamentosNaLoja {
  total: number;
  itens: EquipamentoNaLoja[];
}

export interface PainelDoGestor {
  geradoEm: string;
  indicadores: IndicadoresDoPainel;
  filaGeral: LinhaDaFilaGeral[];
  cargaPorTecnico: CargaDoTecnico[];
  saudePorCliente: SaudeDoCliente[];
  pausas: ChamadoEmPausa[];
  atividadeRecente: AtividadeRecente[];
  artigosParaRevisar: ArtigosParaRevisar;
  equipamentosNaLoja: EquipamentosNaLoja;
  /** The alert threshold of the pauses, in hours. */
  pausaAlertaHoras: number;
}

/** "45 min", "2 h 30 min", "3 dias 4 h": a length of time in minutes, for the manager's numbers. */
export function formatarMinutos(minutos: number): string {
  const total = Math.max(0, Math.round(minutos));
  if (total < 60) return `${total} min`;
  const horas = Math.floor(total / 60);
  const resto = total % 60;
  if (horas < 24) return resto ? `${horas} h ${resto} min` : `${horas} h`;
  const dias = Math.floor(horas / 24);
  const h = horas % 24;
  const nome = dias === 1 ? 'dia' : 'dias';
  return h ? `${dias} ${nome} ${h} h` : `${dias} ${nome}`;
}
