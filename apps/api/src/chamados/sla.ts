import {
  FECHAMENTO_AUTOMATICO_MIN_EXPEDIENTE,
  somarCorrido,
  somarExpediente,
  type Calendario,
  type Pausa,
  type Urgencia,
} from '@glpi/shared';
import { and, desc, eq, gte, isNull, or } from 'drizzle-orm';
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
