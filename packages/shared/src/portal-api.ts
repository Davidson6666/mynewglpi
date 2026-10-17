// Customer portal contracts (docs/etapa-4.md, step 7). What the portal API returns is
// deliberately small and already translated: the customer never receives an internal status
// name, a technician's full name, an internal comment, a confirmed urgency, a deadline of the
// SLA, an AnyDesk ID or anything about remote sessions.
import { STATUS_CHAMADO, type StatusChamado } from './chamados.js';

export interface ChamadoPortalResumo {
  id: string;
  /** Customer code + sequence, e.g. HOSP-EX-12. */
  numero: string;
  titulo: string;
  /** Urgency the customer chose, in store-website words (Crítico, Alto, Normal, Baixo). */
  urgencia: string;
  /** Already in customer language (never the internal status name). */
  statusTexto: string;
  /** True when the customer must act: answer the team, or confirm the solution. */
  precisaDeAcao: boolean;
  encerrado: boolean;
  /** First name only. */
  tecnico: string | null;
  unidade: string | null;
  maquina: string | null;
  abertoEm: string;
}

export interface EventoPortal {
  texto: string;
  em: string;
}

export interface ComentarioPortal {
  id: string;
  /** "Você", or the first name of the author. */
  autor: string;
  daEquipe: boolean;
  texto: string;
  criadoEm: string;
}

export interface ChamadoPortalDetalhe extends ChamadoPortalResumo {
  descricao: string;
  /** Only once resolved or closed. */
  resumoSolucao: string | null;
  /** When the confirmation window ends (only while resolved). */
  prazoConfirmacaoEm: string | null;
  linhaDoTempo: EventoPortal[];
  comentarios: ComentarioPortal[];
}

export interface InicioPortal {
  precisaDeAcao: ChamadoPortalResumo[];
  emAndamento: ChamadoPortalResumo[];
  /** True when there is nothing open: the screen says "Nenhum chamado em aberto". */
  vazio: boolean;
}

/** Privacy of the team: the customer sees only the first name of a technician. */
export function primeiroNome(nome: string | null | undefined): string | null {
  const n = nome?.trim().split(/\s+/)[0];
  return n ? n : null;
}

/** "17/10/2026 às 14:30", Brasília time. */
export function formatarDataHoraCliente(d: Date): string {
  const f = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const p = Object.fromEntries(f.map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} às ${p.hour}:${p.minute}`;
}

export function ehStatus(v: unknown): v is StatusChamado {
  return typeof v === 'string' && (STATUS_CHAMADO as readonly string[]).includes(v);
}

/** Highlighted on the customer's screen: the team waits for the customer. */
export function precisaDeAcao(status: StatusChamado): boolean {
  return status === 'aguardando_cliente' || status === 'resolvido';
}
