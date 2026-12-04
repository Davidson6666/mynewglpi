import type { TipoEventoChamado } from '@glpi/shared';
import { and, eq, gte, inArray, notInArray, sql } from 'drizzle-orm';
import type pg from 'pg';
import type { Db } from '../db/cliente.js';
import { chamadoEventos, chamados } from '../db/schema.js';
import type { Mailer } from '../email/email.js';
import { enviarEmailsPendentes, enviarPendentes, gestores, notificar } from './notificacoes.js';
import { estadoSla, prazoDePrimeiroAtendimento, prazoDeResolucao } from './sla.js';
import type { Telegram } from './telegram.js';
import { verificarAnexosPendentes, type DependenciasVerificacao } from '../anexos/verificacao.js';
import type { Armazenamento } from '../anexos/armazenamento.js';
import { limparNfoVencidos } from '../agente/nfo-retencao.js';
import { vigiarQuedaEmMassa } from '../frota/vigia-queda.js';
import { conferirLiberacao } from '../agente/liberacao-vigia.js';
import { avancarLotes } from '../agente/lote-ajustes.js';

/**
 * Scheduled jobs (every minute): SLA alerts, escalations, overdue tickets, auto-close and
 * notification delivery. They act on behalf of nobody, so they use the glpi_sistema role;
 * the events they write have no author ("Sistema").
 */
export interface DependenciasTarefas {
  db: Db;
  telegram: Telegram;
  appUrl: string;
  maxTentativas: number;
  /** Customer e-mail notices (step 11). Absent: they stay pending. */
  mailer?: Mailer;
  /** AVISOS_EMAIL_ATIVO: false records the notices as simulated and sends nothing. */
  avisosEmailAtivo?: boolean;
  /** Attachment verification (stage 4). Absent while attachment upload is off. */
  anexos?: Omit<DependenciasVerificacao, 'db'>;
  /** Retention period of the inventory snapshots, in days (INVENTARIO_RETENCAO_DIAS). Absent: the job is off. */
  retencaoInventarioDias?: number;
  /** Retention period of the events of the agent, in days (EVENTOS_RETENCAO_DIAS). Absent: the job is off. */
  retencaoEventosDias?: number;
  /** The object store of the msinfo32 files: with it, the files that expired are removed. Absent: they stay (the job is off). */
  armazenamentoNfo?: Armazenamento;
  /** FROTA_VIGIA_ATIVO: the mass-drop watcher of the fleet (it records and, through the Telegram, sends or simulates). Absent: off. */
  frotaVigiaAtivo?: boolean;
}

type Marca = { fase: 'primeiro_atendimento' | 'resolucao' | 'sem_responsavel' };

async function jaMarcado(
  db: Db,
  chamadoId: string,
  tipo: TipoEventoChamado,
  marca: Marca,
  desde: Date,
): Promise<boolean> {
  const [e] = await db
    .select({ id: chamadoEventos.id })
    .from(chamadoEventos)
    .where(
      and(
        eq(chamadoEventos.chamadoId, chamadoId),
        eq(chamadoEventos.tipo, tipo),
        gte(chamadoEventos.criadoEm, desde),
        sql`${chamadoEventos.dados} ->> 'fase' = ${marca.fase}`,
      ),
    )
    .limit(1);
  return !!e;
}

async function marcar(
  db: Db,
  c: { id: string; clienteId: string },
  tipo: TipoEventoChamado,
  marca: Marca,
  agora: Date,
) {
  await db
    .insert(chamadoEventos)
    .values({ chamadoId: c.id, clienteId: c.clienteId, tipo, dados: marca, criadoEm: agora });
}

/** One pass of every job. `agora` is injectable for tests. */
export async function executarTarefas(d: DependenciasTarefas, agora = new Date()): Promise<void> {
  const { db } = d;
  const abertos = await db
    .select()
    .from(chamados)
    .where(notInArray(chamados.status, ['resolvido', 'fechado']));
  const listaGestores = abertos.length ? await gestores(db) : [];

  for (const c of abertos) {
    const sla = await estadoSla(db, c.id);
    const responsavelOuGestores = c.responsavelId ? [c.responsavelId] : listaGestores;

    // First response (calendar time, never paused).
    if (!c.primeiroAtendimentoEm) {
      const alerta = prazoDePrimeiroAtendimento(
        c.abertoEm,
        sla.politica,
        sla.politica.alertaPercentual / 100,
      );
      if (
        agora >= alerta &&
        !(await jaMarcado(db, c.id, 'sla_alerta', { fase: 'primeiro_atendimento' }, c.abertoEm))
      ) {
        await marcar(db, c, 'sla_alerta', { fase: 'primeiro_atendimento' }, agora);
        await notificar(db, {
          tipo: 'sla_alerta',
          chamadoId: c.id,
          clienteId: c.clienteId,
          destinatarios: responsavelOuGestores,
        });
      }
      // Without an assignee: critical after N minutes; others at the alert threshold.
      if (!c.responsavelId) {
        const limite = sla.politica.escalarSemResponsavelMin
          ? new Date(c.abertoEm.getTime() + sla.politica.escalarSemResponsavelMin * 60_000)
          : alerta;
        if (
          agora >= limite &&
          !(await jaMarcado(db, c.id, 'escalonado', { fase: 'sem_responsavel' }, c.abertoEm))
        ) {
          await marcar(db, c, 'escalonado', { fase: 'sem_responsavel' }, agora);
          await notificar(db, {
            tipo: 'escalonamento',
            chamadoId: c.id,
            clienteId: c.clienteId,
            destinatarios: listaGestores,
          });
        }
      }
      if (
        agora >= c.prazoPrimeiroAtendimento &&
        !(await jaMarcado(db, c.id, 'sla_estourado', { fase: 'primeiro_atendimento' }, c.abertoEm))
      ) {
        await marcar(db, c, 'sla_estourado', { fase: 'primeiro_atendimento' }, agora);
        await notificar(db, {
          tipo: 'sla_estourado',
          chamadoId: c.id,
          clienteId: c.clienteId,
          destinatarios: listaGestores,
        });
      }
    }

    // Resolution (stopped while paused: no deadline).
    const prazo = prazoDeResolucao(sla.base, sla.politica, sla.cal, sla.pausas);
    if (prazo) {
      const alerta = prazoDeResolucao(
        sla.base,
        sla.politica,
        sla.cal,
        sla.pausas,
        sla.politica.alertaPercentual / 100,
      );
      if (
        alerta &&
        agora >= alerta &&
        !(await jaMarcado(db, c.id, 'sla_alerta', { fase: 'resolucao' }, sla.base))
      ) {
        await marcar(db, c, 'sla_alerta', { fase: 'resolucao' }, agora);
        await notificar(db, {
          tipo: 'sla_alerta',
          chamadoId: c.id,
          clienteId: c.clienteId,
          destinatarios: responsavelOuGestores,
        });
      }
      if (
        agora >= prazo &&
        !(await jaMarcado(db, c.id, 'sla_estourado', { fase: 'resolucao' }, sla.base))
      ) {
        await marcar(db, c, 'sla_estourado', { fase: 'resolucao' }, agora);
        await notificar(db, {
          tipo: 'sla_estourado',
          chamadoId: c.id,
          clienteId: c.clienteId,
          destinatarios: listaGestores,
        });
      }
    }
  }

  // Auto-close resolved tickets after the confirmation deadline.
  const vencidos = await db
    .select({ id: chamados.id, clienteId: chamados.clienteId, prazo: chamados.prazoConfirmacao })
    .from(chamados)
    .where(eq(chamados.status, 'resolvido'));
  const fechar = vencidos.filter((v) => v.prazo && agora >= v.prazo);
  if (fechar.length) {
    await db
      .update(chamados)
      .set({ status: 'fechado', fechadoEm: agora })
      .where(
        inArray(
          chamados.id,
          fechar.map((f) => f.id),
        ),
      );
    await db.insert(chamadoEventos).values(
      fechar.map((f) => ({
        chamadoId: f.id,
        clienteId: f.clienteId,
        tipo: 'fechado_automaticamente' as const,
        criadoEm: agora,
      })),
    );
  }

  await enviarPendentes(db, d.telegram, {
    appUrl: d.appUrl,
    maxTentativas: d.maxTentativas,
    agora,
  });

  // Copies of personal data made for LGPD requests are deleted after 7 days (step 13).
  await db.execute(sql`select lgpd_apagar_copias_vencidas()`);

  if (d.mailer) {
    await enviarEmailsPendentes(db, d.mailer, {
      appUrl: d.appUrl,
      maxTentativas: d.maxTentativas,
      agora,
      ativo: d.avisosEmailAtivo ?? false,
    });
  }

  if (d.anexos) await verificarAnexosPendentes({ db, ...d.anexos });

  // The msinfo32 files that expired: the object first, then the row (a failure of the store leaves the row for the next minute).
  if (d.armazenamentoNfo) {
    const armazenamento = d.armazenamentoNfo;
    await limparNfoVencidos(db, (chave) => armazenamento.apagar(chave));
  }

  // Scheduled actions (2026-11-14, migration 0061): open the occurrence that is due, ask the action on the machines that are online (at most
  // 5 per schedule per minute, in the name of whoever created it) and close the windows that ended. Before the retention, which stays the last job.
  await db.execute(sql`select agendamentos_abrir()`);
  await db.execute(sql`select agendamentos_pedir()`);
  await db.execute(sql`select agendamentos_fechar()`);

  // Retention of the events of the agent (2026-11-15): removes what is older than the period; audits only when something was removed.
  if (d.retencaoEventosDias) {
    await db.execute(sql`select agente_eventos_limpar(${d.retencaoEventosDias}::integer)`);
  }

  // Retention of the inventory: the database function does the work, keeps the latest snapshot of every machine,
  // audits the run and refuses to run twice within 23 hours, so calling it every minute is harmless. It is the
  // LAST job, so a refusal (for instance, a period below the minimum) never stops the others.
  if (d.retencaoInventarioDias) {
    await db.execute(
      sql`select inventario_retencao(${d.retencaoInventarioDias}::integer, 'agendada')`,
    );
  }

  // Pilot release (2026-12-03): pauses the offer when the machines that updated went silent. Not tied to FROTA_VIGIA_ATIVO: it is a protection.
  await conferirLiberacao({ db, telegram: d.telegram, appUrl: d.appUrl });

  // Batches of Windows tweaks (2026-12-04): asks the next tweak of each machine. Only runs what a user launched, so it has no switch.
  await avancarLotes({ db });

  // Fleet mass-drop watcher (2026-12-03). LAST, after the retention: a failure here is reported but never stops another job.
  if (d.frotaVigiaAtivo) await vigiarQuedaEmMassa({ db, telegram: d.telegram, appUrl: d.appUrl });
}

const CHAVE_TRAVA = 4_242_001;

/**
 * Starts the minute loop. A session-level advisory lock makes sure only one API
 * instance runs the jobs at a time.
 */
export function agendarTarefas(
  d: DependenciasTarefas,
  pool: pg.Pool,
  registrarErro: (err: unknown) => void,
): () => void {
  let rodando = false;
  const passo = async () => {
    if (rodando) return;
    rodando = true;
    const cliente = await pool.connect();
    try {
      const r = await cliente.query<{ ok: boolean }>('select pg_try_advisory_lock($1) as ok', [
        CHAVE_TRAVA,
      ]);
      if (!r.rows[0]?.ok) return;
      try {
        await executarTarefas(d);
      } finally {
        await cliente.query('select pg_advisory_unlock($1)', [CHAVE_TRAVA]);
      }
    } catch (err) {
      registrarErro(err);
    } finally {
      cliente.release();
      rodando = false;
    }
  };
  const t = setInterval(() => void passo(), 60_000);
  t.unref();
  void passo();
  return () => clearInterval(t);
}
