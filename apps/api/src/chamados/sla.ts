import {
  FECHAMENTO_AUTOMATICO_MIN_EXPEDIENTE,
  somarCorrido,
  somarExpediente,
  type Calendario,
  type Pausa,
  type Urgencia,
} from '@glpi/shared';
import { and, desc, eq, gte, isNull, or, sql } from 'drizzle-orm';
import type { Db, Tx } from '../db/cliente.js';
import {
  chamadoEventos,
  chamados,
  feriados,
  horariosExpediente,
  pausas,
  politicasSla,
} from '../db/schema.js';

type Conexao = Db | Tx;
const hhmm = (t: string | null) => (t ? t.slice(0, 5) : null);

/** Business hours and holidays from the database (configurable on screen). */
export async function carregarCalendario(db: Conexao): Promise<Calendario> {
  const hs = await db.select().from(horariosExpediente);
  const fs = await db
    .select()
    .from(feriados)
    .where(gte(feriados.data, new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10)));
  return {
    horarios: hs.map((h) => ({
      diaSemana: h.diaSemana,
      inicio: hhmm(h.inicio) ?? '00:00',
      fim: hhmm(h.fim) ?? '00:00',
      pausaInicio: hhmm(h.pausaInicio),
      pausaFim: hhmm(h.pausaFim),
    })),
    feriados: fs.map((f) => ({
      data: f.data,
      tipo: f.tipo,
      horarioInicio: hhmm(f.horarioInicio),
      horarioFim: hhmm(f.horarioFim),
    })),
  };
}

export type Politica = typeof politicasSla.$inferSelect;

/** Customer-specific policy when it exists, otherwise the default one. */
export async function politicaPara(
  db: Conexao,
  clienteId: string,
  urgencia: Urgencia,
): Promise<Politica> {
  const linhas = await db
    .select()
    .from(politicasSla)
    .where(
      and(
        eq(politicasSla.urgencia, urgencia),
        or(eq(politicasSla.clienteId, clienteId), isNull(politicasSla.clienteId)),
      ),
    );
  const p =
    linhas.find((l) => l.clienteId === clienteId) ?? linhas.find((l) => l.clienteId === null);
  if (!p) throw new Error(`no SLA policy for ${urgencia}`);
  return p;
}

/** Resolution deadline (null while paused). `fracao` < 1 gives the alert threshold. */
export function prazoDeResolucao(
  base: Date,
  politica: Politica,
  cal: Calendario,
  ps: Pausa[],
  fracao = 1,
): Date | null {
  const minutos = politica.prazoResolucaoMin * fracao;
  return politica.resolucaoContagem === 'corrido'
    ? somarCorrido(base, minutos, ps)
    : somarExpediente(base, minutos, cal, ps);
}

/** First response: calendar time from opening, never affected by pauses. */
export function prazoDePrimeiroAtendimento(abertoEm: Date, politica: Politica, fracao = 1): Date {
  return new Date(abertoEm.getTime() + politica.prazoRespostaMin * fracao * 60_000);
}

/** Auto-close deadline after resolution: 24 business hours. */
export function prazoDeConfirmacao(resolvidoEm: Date, cal: Calendario): Date {
  const p = somarExpediente(resolvidoEm, FECHAMENTO_AUTOMATICO_MIN_EXPEDIENTE, cal);
  if (!p) throw new Error('confirmation deadline unavailable');
  return p;
}

export interface EstadoSla {
  base: Date;
  politica: Politica;
  pausas: Pausa[];
}

/**
 * Start of the current resolution clock: the last reopening, or the opening. Pauses
 * before that moment do not matter.
 */
export async function estadoSla(
  db: Conexao,
  chamadoId: string,
): Promise<EstadoSla & { cal: Calendario }> {
  const [c] = await db.select().from(chamados).where(eq(chamados.id, chamadoId));
  if (!c) throw new Error('chamado not found');
  const [reabertura] = await db
    .select({ em: chamadoEventos.criadoEm })
    .from(chamadoEventos)
    .where(and(eq(chamadoEventos.chamadoId, chamadoId), eq(chamadoEventos.tipo, 'reaberto')))
    .orderBy(desc(chamadoEventos.criadoEm))
    .limit(1);
  const base = reabertura?.em ?? c.abertoEm;
  const ps = (await db.select().from(pausas).where(eq(pausas.chamadoId, chamadoId)))
    .filter((p) => (p.fim ?? new Date(8.64e15)) > base)
    .map((p) => ({ inicio: p.inicio, fim: p.fim }));
  const politica = await politicaPara(db, c.clienteId, c.urgenciaConfirmada ?? c.urgenciaDeclarada);
  return { base, politica, pausas: ps, cal: await carregarCalendario(db) };
}

/** Recomputes and stores both deadlines after any change that affects them. */
export async function recalcularPrazos(tx: Tx, chamadoId: string): Promise<void> {
  const [c] = await tx.select().from(chamados).where(eq(chamados.id, chamadoId));
  if (!c) return;
  const e = await estadoSla(tx, chamadoId);
  await tx
    .update(chamados)
    .set({
      prazoPrimeiroAtendimento: prazoDePrimeiroAtendimento(c.abertoEm, e.politica),
      prazoResolucao: prazoDeResolucao(e.base, e.politica, e.cal, e.pausas),
    })
    .where(eq(chamados.id, chamadoId));
}

// ---------- Readers for customer users ----------
// Customers cannot read the SLA policy, business hours or holidays (team-only RLS). The portal
// computes deadlines through three narrow SECURITY DEFINER functions (migration 0015) that
// return only what a deadline needs; the policy one answers only for customers the caller
// may see. Same result shapes as politicaPara() and carregarCalendario().

export async function politicaParaPortal(
  tx: Tx,
  clienteId: string,
  urgencia: Urgencia,
): Promise<Politica> {
  const r = await tx.execute<{
    id: string;
    cliente_id: string | null;
    urgencia: Urgencia;
    prazo_resposta_min: number;
    prazo_resolucao_min: number;
    resolucao_contagem: 'corrido' | 'expediente';
    alerta_percentual: number;
    escalar_sem_responsavel_min: number | null;
  }>(sql`select * from app_politica_sla(${clienteId}::uuid, ${urgencia}::urgencia)`);
  const l =
    r.rows.find((x) => x.cliente_id === clienteId) ?? r.rows.find((x) => x.cliente_id === null);
  if (!l) throw new Error(`no SLA policy for ${urgencia}`);
  return {
    id: l.id,
    clienteId: l.cliente_id,
    urgencia: l.urgencia,
    prazoRespostaMin: l.prazo_resposta_min,
    prazoResolucaoMin: l.prazo_resolucao_min,
    resolucaoContagem: l.resolucao_contagem,
    alertaPercentual: l.alerta_percentual,
    escalarSemResponsavelMin: l.escalar_sem_responsavel_min,
  };
}

export async function carregarCalendarioPortal(tx: Tx): Promise<Calendario> {
  const hs = await tx.execute<{
    dia_semana: number;
    inicio: string;
    fim: string;
    pausa_inicio: string | null;
    pausa_fim: string | null;
  }>(
    sql`select dia_semana, inicio::text, fim::text, pausa_inicio::text, pausa_fim::text from app_horarios_expediente()`,
  );
  const fs = await tx.execute<{
    data: string;
    tipo: 'fechado' | 'horario_reduzido';
    horario_inicio: string | null;
    horario_fim: string | null;
  }>(
    sql`select data::text, tipo::text, horario_inicio::text, horario_fim::text from app_feriados()`,
  );
  return {
    horarios: hs.rows.map((h) => ({
      diaSemana: h.dia_semana,
      inicio: hhmm(h.inicio) ?? '00:00',
      fim: hhmm(h.fim) ?? '00:00',
      pausaInicio: hhmm(h.pausa_inicio),
      pausaFim: hhmm(h.pausa_fim),
    })),
    feriados: fs.rows.map((f) => ({
      data: f.data,
      tipo: f.tipo,
      horarioInicio: hhmm(f.horario_inicio),
      horarioFim: hhmm(f.horario_fim),
    })),
  };
}
