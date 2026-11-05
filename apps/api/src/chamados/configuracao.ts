import {
  feriadoSchema,
  horariosSchema,
  idParamSchema,
  politicaSlaSchema,
  urgenciaParamSchema,
} from '@glpi/shared';
import { and, asc, desc, eq, gte, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { registrarAuditoria } from '../auditoria.js';
import { autenticado, exigir, usuarioObrigatorio } from '../autorizacao.js';
import {
  chamados,
  maquinas,
  feriados,
  horariosExpediente,
  notificacoes,
  politicasSla,
} from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';

/** Business hours, holidays and default SLA policies; panel notifications. */
export function rotasConfiguracao(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const gerenciar = exigir('gerenciar_expediente');

  app.get('/api/expediente', { config: exigir('ver_chamados') }, async (req) =>
    req.comoUsuario(async (tx) => ({
      horarios: await tx
        .select()
        .from(horariosExpediente)
        .orderBy(asc(horariosExpediente.diaSemana)),
      feriados: await tx
        .select()
        .from(feriados)
        .where(
          gte(feriados.data, new Date(Date.now() - 31 * 86_400_000).toISOString().slice(0, 10)),
        )
        .orderBy(asc(feriados.data)),
      politicas: await tx.select().from(politicasSla).where(isNull(politicasSla.clienteId)),
    })),
  );

  app.put(
    '/api/expediente/horarios',
    { config: gerenciar, schema: { body: horariosSchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      await req.comoUsuario(async (tx) => {
        await tx.delete(horariosExpediente);
        if (req.body.dias.length) await tx.insert(horariosExpediente).values(req.body.dias);
        await registrarAuditoria(tx, {
          acao: 'expediente_alterado',
          usuarioId: u.id,
          entidade: 'horarios_expediente',
          ip: req.ip,
        });
      });
      return reply.status(204).send();
    },
  );

  app.post(
    '/api/feriados',
    { config: gerenciar, schema: { body: feriadoSchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      const f = await req.comoUsuario(async (tx) => {
        const [novo] = await tx.insert(feriados).values(req.body).returning();
        if (!novo) throw new Error('feriado not created');
        await registrarAuditoria(tx, {
          acao: 'feriado_criado',
          usuarioId: u.id,
          entidade: 'feriados',
          entidadeId: novo.id,
          ip: req.ip,
        });
        return novo;
      });
      return reply.status(201).send({ id: f.id });
    },
  );

  app.delete(
    '/api/feriados/:id',
    { config: gerenciar, schema: { params: idParamSchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      await req.comoUsuario(async (tx) => {
        const [f] = await tx
          .delete(feriados)
          .where(eq(feriados.id, req.params.id))
          .returning({ id: feriados.id });
        if (!f) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
        await registrarAuditoria(tx, {
          acao: 'feriado_removido',
          usuarioId: u.id,
          entidade: 'feriados',
          entidadeId: f.id,
          ip: req.ip,
        });
      });
      return reply.status(204).send();
    },
  );

  // Default policy per urgency. Existing tickets keep their deadlines; new ones use the new values.
  app.put(
    '/api/politicas-sla/:urgencia',
    { config: gerenciar, schema: { params: urgenciaParamSchema, body: politicaSlaSchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      await req.comoUsuario(async (tx) => {
        const [p] = await tx
          .update(politicasSla)
          .set(req.body)
          .where(
            and(isNull(politicasSla.clienteId), eq(politicasSla.urgencia, req.params.urgencia)),
          )
          .returning({ id: politicasSla.id });
        if (!p) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
        await registrarAuditoria(tx, {
          acao: 'politica_sla_alterada',
          usuarioId: u.id,
          entidade: 'politicas_sla',
          entidadeId: p.id,
          ip: req.ip,
        });
      });
      return reply.status(204).send();
    },
  );

  // ---------- Panel notifications ----------
  app.get('/api/notificacoes', { config: autenticado }, async (req) =>
    req.comoUsuario((tx) =>
      tx
        .select({
          id: notificacoes.id,
          tipo: notificacoes.tipo,
          canal: notificacoes.canal,
          status: notificacoes.status,
          // A notice about an LGPD request points to the request, not to a ticket.
          chamadoId: sql<
            string | null
          >`case when ${notificacoes.tipo} in ('solicitacao_lgpd', 'disco_falhando') then null else ${notificacoes.referenciaId} end`,
          // A disk notice points to the machine (the name is the only thing from the machine that appears).
          maquinaId: maquinas.id,
          maquinaNome: maquinas.nome,
          numero: chamados.numero,
          titulo: chamados.titulo,
          criadaEm: notificacoes.criadaEm,
          lidaEm: notificacoes.lidaEm,
        })
        .from(notificacoes)
        .leftJoin(chamados, eq(chamados.id, notificacoes.referenciaId))
        .leftJoin(
          maquinas,
          and(eq(notificacoes.tipo, 'disco_falhando'), eq(maquinas.id, notificacoes.referenciaId)),
        )
        .orderBy(desc(notificacoes.criadaEm))
        .limit(50),
    ),
  );

  app.post('/api/notificacoes/lidas', { config: autenticado }, async (req, reply) => {
    const u = usuarioObrigatorio(req);
    await req.comoUsuario((tx) =>
      tx
        .update(notificacoes)
        .set({ lidaEm: sql`now()` })
        .where(and(eq(notificacoes.destinatarioId, u.id), isNull(notificacoes.lidaEm))),
    );
    return reply.status(204).send();
  });
}
