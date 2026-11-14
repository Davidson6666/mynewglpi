// Scheduled and repeated actions (David, 2026-11-14; docs/superpowers/specs/2026-11-14-agendar-acoes-design.md). The team creates, lists, pauses
// and deletes the schedules of a customer and reads how each occurrence went, machine by machine. Everything that matters is decided by the
// database functions of migration 0061 (permission, portfolio, the five allowed actions, the machines of the same customer); the minute job
// asks the actions through the same function the screen uses. Needs `executar_acoes_remotas`; a customer user gets the 404 of a missing route.
import {
  criarAgendamentoSchema,
  estadoDaAcao,
  idParamSchema,
  type AgendamentoDoCliente,
  type EstadoAcaoRemota,
  type ExecucaoDaOcorrencia,
  type OcorrenciaDoAgendamento,
  type ResumoDaOcorrencia,
} from '@glpi/shared';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { naoEncontrado } from '../acesso.js';
import { exigir } from '../autorizacao.js';
import {
  acoesRemotas,
  agendamentoExecucoes,
  agendamentoFechamentos,
  agendamentoMaquinas,
  agendamentoOcorrencias,
  agendamentos,
  maquinas,
  usuarios,
} from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';

const executar = exigir('executar_acoes_remotas');
const ativoSchema = z.object({ ativo: z.boolean() }).strict();

function mensagemDoBanco(e: unknown): string {
  const causa = (e as { cause?: { message?: string } }).cause?.message ?? '';
  return `${(e as Error).message ?? ''} ${causa}`;
}

/** What the database says when it refuses, as a sentence for the technician. */
const RECUSAS: Record<string, { status: number; texto: string }> = {
  maquina_de_outro_cliente: { status: 400, texto: 'Escolha só máquinas deste cliente.' },
  no_passado: { status: 400, texto: 'Essa data e hora já passaram. Escolha um horário futuro.' },
  muitos_agendamentos: {
    status: 409,
    texto: 'Este cliente já tem 30 agendamentos. Apague algum antes de criar outro.',
  },
  acao_invalida: { status: 400, texto: 'Confira a ação, o horário e as máquinas escolhidas.' },
};

/** Turns the failure of a database function into an answer: not found for what the user cannot see, a sentence for the rest. */
function recusar(e: unknown): never {
  const m = mensagemDoBanco(e);
  if (/nao_encontrado|sem_permissao/.test(m)) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
  for (const [codigo, r] of Object.entries(RECUSAS)) {
    if (m.includes(codigo)) throw new ErroHttp(r.status, r.texto);
  }
  throw e;
}

interface Linha {
  resultado: 'pedida' | 'recusada' | 'pulada';
  estado: EstadoAcaoRemota | null;
}

function resumo(previstaEm: Date, fechada: boolean, linhas: Linha[]): ResumoDaOcorrencia {
  const r: ResumoDaOcorrencia = {
    previstaEm: previstaEm.toISOString(),
    fechada,
    total: linhas.length,
    concluidas: 0,
    emAndamento: 0,
    falhas: 0,
    recusadas: 0,
    puladas: 0,
  };
  for (const l of linhas) {
    if (l.resultado === 'recusada') r.recusadas++;
    else if (l.resultado === 'pulada') r.puladas++;
    else if (l.estado === 'concluida') r.concluidas++;
    else if (l.estado === 'aguardando' || l.estado === 'em_execucao') r.emAndamento++;
    else r.falhas++;
  }
  return r;
}

/** The state of the asked action (null when nothing was asked: refused or skipped). */
function estadoDaPedida(e: {
  resultado: string;
  expiraEm: Date | null;
  entregueEm: Date | null;
  concluidaEm: Date | null;
  acaoResultado: string | null;
  pedidaEm: Date | null;
  acao: string | null;
}): EstadoAcaoRemota | null {
  if (e.resultado !== 'pedida' || !e.pedidaEm || !e.expiraEm) return null;
  return estadoDaAcao({
    expiraEm: e.expiraEm,
    entregueEm: e.entregueEm,
    concluidaEm: e.concluidaEm,
    resultado: e.acaoResultado,
    pedidaEm: e.pedidaEm,
    acao: e.acao,
  });
}

export function rotasAgendamentos(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/api/clientes/:id/agendamentos',
    { config: executar, schema: { params: idParamSchema } },
    async (req): Promise<AgendamentoDoCliente[]> => {
      const clienteId = req.params.id;
      const r = await req.comoUsuario(async (tx) => {
        const visivel = await tx.execute<{ ok: boolean }>(
          sql`select ${clienteId}::uuid in (select app_clientes_visiveis()) as ok`,
        );
        if (!visivel.rows[0]?.ok) return null;
        const itens = await tx
          .select({ a: agendamentos, criadoPor: usuarios.nome })
          .from(agendamentos)
          .leftJoin(usuarios, eq(usuarios.id, agendamentos.criadoPorId))
          .where(and(eq(agendamentos.clienteId, clienteId), isNull(agendamentos.apagadoEm)))
          .orderBy(asc(agendamentos.criadoEm), asc(agendamentos.id));
        const ids = itens.map((i) => i.a.id);
        if (ids.length === 0) return { itens, escolhidas: [], ocorrencias: [], execucoes: [] };
        const escolhidas = await tx
          .select()
          .from(agendamentoMaquinas)
          .where(inArray(agendamentoMaquinas.agendamentoId, ids));
        // The latest occurrence of each schedule and how every machine went in it.
        const ocorrencias = await tx
          .selectDistinctOn([agendamentoOcorrencias.agendamentoId], {
            id: agendamentoOcorrencias.id,
            agendamentoId: agendamentoOcorrencias.agendamentoId,
            previstaEm: agendamentoOcorrencias.previstaEm,
            fechada: sql<boolean>`${agendamentoFechamentos.ocorrenciaId} is not null`,
          })
          .from(agendamentoOcorrencias)
          .leftJoin(
            agendamentoFechamentos,
            eq(agendamentoFechamentos.ocorrenciaId, agendamentoOcorrencias.id),
          )
          .where(inArray(agendamentoOcorrencias.agendamentoId, ids))
          .orderBy(agendamentoOcorrencias.agendamentoId, desc(agendamentoOcorrencias.previstaEm));
        const execucoes = ocorrencias.length
          ? await tx
              .select({
                ocorrenciaId: agendamentoExecucoes.ocorrenciaId,
                resultado: agendamentoExecucoes.resultado,
                expiraEm: acoesRemotas.expiraEm,
                entregueEm: acoesRemotas.entregueEm,
                concluidaEm: acoesRemotas.concluidaEm,
                acaoResultado: acoesRemotas.resultado,
                pedidaEm: acoesRemotas.pedidaEm,
                acao: acoesRemotas.acao,
              })
              .from(agendamentoExecucoes)
              .leftJoin(acoesRemotas, eq(acoesRemotas.id, agendamentoExecucoes.acaoId))
              .where(
                inArray(
                  agendamentoExecucoes.ocorrenciaId,
                  ocorrencias.map((o) => o.id),
                ),
              )
          : [];
        return { itens, escolhidas, ocorrencias, execucoes };
      });
      if (!r) return naoEncontrado(req, 'clientes', clienteId);
      return r.itens.map(({ a, criadoPor }): AgendamentoDoCliente => {
        const oc = r.ocorrencias.find((o) => o.agendamentoId === a.id);
        const linhas: Linha[] = r.execucoes
          .filter((e) => oc && e.ocorrenciaId === oc.id)
          .map((e) => ({ resultado: e.resultado, estado: estadoDaPedida(e) }));
        return {
          id: a.id,
          nome: a.nome,
          acao: a.acao as AgendamentoDoCliente['acao'],
          alvo: a.alvo,
          maquinaIds: r.escolhidas.filter((m) => m.agendamentoId === a.id).map((m) => m.maquinaId),
          repeticao: a.repeticao,
          hora: a.hora.slice(0, 5),
          dataInicial: a.dataInicial,
          diaDaSemana: a.diaDaSemana,
          diaDoMes: a.diaDoMes,
          janelaHoras: a.janelaHoras,
          ativo: a.ativo,
          concluido: a.proximaEm === null,
          proximaEm: a.proximaEm?.toISOString() ?? null,
          criadoPor,
          criadoEm: a.criadoEm.toISOString(),
          ultima: oc ? resumo(oc.previstaEm, oc.fechada, linhas) : null,
        };
      });
    },
  );

  app.post(
    '/api/clientes/:id/agendamentos',
    { config: executar, schema: { params: idParamSchema, body: criarAgendamentoSchema } },
    async (req, reply): Promise<{ id: string }> => {
      const c = req.body;
      try {
        const id = await req.comoUsuario(async (tx) => {
          const lista =
            c.maquinaIds && c.maquinaIds.length > 0
              ? sql`array[${sql.join(
                  c.maquinaIds.map((m) => sql`${m}::uuid`),
                  sql`, `,
                )}]::uuid[]`
              : c.maquinaIds
                ? sql`'{}'::uuid[]`
                : sql`null::uuid[]`;
          const r = await tx.execute<{ id: string }>(sql`
            select agendamento_criar(${req.params.id}::uuid, ${c.nome ?? null}::text, ${c.acao}::text, ${c.alvo}::text, ${lista},
              ${c.repeticao}::text, ${c.hora}::text, ${c.dataInicial ?? null}::date, ${c.diaDaSemana ?? null}::integer,
              ${c.diaDoMes ?? null}::integer, ${c.janelaHoras}::integer) as id`);
          return r.rows[0]?.id;
        });
        if (!id) throw new ErroHttp(500, MENSAGENS.interno);
        void reply.status(201);
        return { id };
      } catch (e) {
        if (e instanceof ErroHttp) throw e;
        if (/sem_permissao/.test(mensagemDoBanco(e))) {
          return naoEncontrado(req, 'clientes', req.params.id);
        }
        return recusar(e);
      }
    },
  );

  app.put(
    '/api/agendamentos/:id/ativo',
    { config: executar, schema: { params: idParamSchema, body: ativoSchema } },
    async (req, reply) => {
      try {
        await req.comoUsuario((tx) =>
          tx.execute(
            sql`select agendamento_pausar(${req.params.id}::uuid, ${req.body.ativo}::boolean)`,
          ),
        );
      } catch (e) {
        return recusar(e);
      }
      return reply.status(204).send();
    },
  );

  app.delete(
    '/api/agendamentos/:id',
    { config: executar, schema: { params: idParamSchema } },
    async (req, reply) => {
      try {
        await req.comoUsuario((tx) =>
          tx.execute(sql`select agendamento_apagar(${req.params.id}::uuid)`),
        );
      } catch (e) {
        return recusar(e);
      }
      return reply.status(204).send();
    },
  );

  app.get(
    '/api/agendamentos/:id/ocorrencias',
    { config: executar, schema: { params: idParamSchema } },
    async (req): Promise<OcorrenciaDoAgendamento[]> => {
      const r = await req.comoUsuario(async (tx) => {
        const [a] = await tx
          .select({ id: agendamentos.id })
          .from(agendamentos)
          .where(and(eq(agendamentos.id, req.params.id), isNull(agendamentos.apagadoEm)));
        if (!a) return null;
        const ocorrencias = await tx
          .select({
            id: agendamentoOcorrencias.id,
            previstaEm: agendamentoOcorrencias.previstaEm,
            fechaEm: agendamentoOcorrencias.fechaEm,
            fechada: sql<boolean>`${agendamentoFechamentos.ocorrenciaId} is not null`,
          })
          .from(agendamentoOcorrencias)
          .leftJoin(
            agendamentoFechamentos,
            eq(agendamentoFechamentos.ocorrenciaId, agendamentoOcorrencias.id),
          )
          .where(eq(agendamentoOcorrencias.agendamentoId, a.id))
          .orderBy(desc(agendamentoOcorrencias.previstaEm))
          .limit(10);
        const execucoes = ocorrencias.length
          ? await tx
              .select({
                ocorrenciaId: agendamentoExecucoes.ocorrenciaId,
                maquinaId: agendamentoExecucoes.maquinaId,
                maquina: maquinas.nome,
                resultado: agendamentoExecucoes.resultado,
                motivo: agendamentoExecucoes.motivo,
                expiraEm: acoesRemotas.expiraEm,
                entregueEm: acoesRemotas.entregueEm,
                concluidaEm: acoesRemotas.concluidaEm,
                acaoResultado: acoesRemotas.resultado,
                pedidaEm: acoesRemotas.pedidaEm,
                acao: acoesRemotas.acao,
              })
              .from(agendamentoExecucoes)
              .leftJoin(maquinas, eq(maquinas.id, agendamentoExecucoes.maquinaId))
              .leftJoin(acoesRemotas, eq(acoesRemotas.id, agendamentoExecucoes.acaoId))
              .where(
                inArray(
                  agendamentoExecucoes.ocorrenciaId,
                  ocorrencias.map((o) => o.id),
                ),
              )
              .orderBy(asc(maquinas.nome), asc(agendamentoExecucoes.criadoEm))
          : [];
        return { ocorrencias, execucoes };
      });
      if (!r) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      return r.ocorrencias.map((o): OcorrenciaDoAgendamento => ({
        id: o.id,
        previstaEm: o.previstaEm.toISOString(),
        fechaEm: o.fechaEm.toISOString(),
        fechada: o.fechada,
        execucoes: r.execucoes
          .filter((e) => e.ocorrenciaId === o.id)
          .map((e): ExecucaoDaOcorrencia => ({
            maquinaId: e.maquinaId,
            maquina: e.maquina,
            resultado: e.resultado,
            motivo: e.motivo,
            estado: estadoDaPedida(e),
          })),
      }));
    },
  );
}
