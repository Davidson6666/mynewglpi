// What a customer can DO on a ticket (docs/etapa-4.md, step 9): comment, confirm the solution,
// and "O problema continua". Rules written down before implementing:
//  - who acts: the user who opened the ticket and the customer manager, with the unit
//    released. It is the visibility rule of step 4 (`escopo` + RLS): who cannot see the
//    ticket gets the same 404 as for a ticket that does not exist;
//  - confirm: only a `resolvido` ticket; it closes with a record. Late is refused: once the
//    automatic closing has run, the ticket is `fechado` and the answer is 409;
//  - "O problema continua" (description of at least 10 letters is required):
//      resolvido                 -> em_atendimento, same technician (aberto if there is none)
//      fechado, under 7 days     -> aberto, same technician (the 7 days are also in the database)
//      fechado, 7 days or more   -> a NEW ticket linked to the old one;
//  - comments: plain text, always public, never edited or deleted, 60 per hour per user (the
//    database counts), not on a closed ticket. Escaping is done on display;
//  - notices go to the team PANEL (the assignee, or the store managers when there is none).
//    Comments and reopenings of an existing ticket never reach Telegram (those types are not
//    in the group list); only the NEW ticket of a reopening after 7 days is announced to the
//    group, like any new ticket.
import {
  DIAS_REABERTURA,
  comentarioPortalSchema,
  idParamSchema,
  numeroExibido,
  reabrirPortalSchema,
  type ComentarioPortal,
  type ReaberturaPortalResposta,
} from '@glpi/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { naoEncontrado } from '../acesso.js';
import { registrarAuditoria } from '../auditoria.js';
import { exigirCliente } from '../autorizacao.js';
import { gestores, notificar } from '../chamados/notificacoes.js';
import {
  carregarCalendarioPortal,
  politicaParaPortal,
  prazoDePrimeiroAtendimento,
  prazoDeResolucao,
} from '../chamados/sla.js';
import type { Tx } from '../db/cliente.js';
import { chamadoComentarios, chamadoEventos, chamados, clientes } from '../db/schema.js';
import { ErroHttp } from '../erros.js';
import { escopo, soCliente } from './rotas.js';

type Chamado = typeof chamados.$inferSelect;

export function rotasPortalAcoes(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const ver = exigirCliente('ver_chamados');
  const hoje = () => app.deps.agora?.() ?? new Date();

  /** The ticket, only if this user may act on it (requester, or manager of the unit). */
  async function doUsuario(tx: Tx, usuarioId: string, id: string): Promise<Chamado | null> {
    const [c] = await tx
      .select()
      .from(chamados)
      .where(and(await escopo(tx, usuarioId), eq(chamados.id, id)));
    return c ?? null;
  }

  async function numeroDe(tx: Tx, c: { clienteId: string; numero: number }): Promise<string> {
    const [cli] = await tx
      .select({ codigo: clientes.codigoCliente })
      .from(clientes)
      .where(eq(clientes.id, c.clienteId));
    return numeroExibido(cli?.codigo ?? '', c.numero);
  }

  /** Panel notice for the assignee, or for the store managers when nobody is assigned. */
  async function avisarEquipe(
    tx: Tx,
    c: { id: string; clienteId: string; responsavelId: string | null },
    tipo: 'comentario' | 'reaberto',
  ): Promise<void> {
    await notificar(tx, {
      tipo,
      chamadoId: c.id,
      clienteId: c.clienteId,
      destinatarios: c.responsavelId ? [c.responsavelId] : await gestores(tx),
    });
  }

  // ---------- Comment ----------
  app.post(
    '/api/portal/chamados/:id/comentarios',
    { config: ver, schema: { params: idParamSchema, body: comentarioPortalSchema } },
    async (req, reply) => {
      const u = soCliente(req);
      const r = await req.comoUsuario(async (tx) => {
        const c = await doUsuario(tx, u.id, req.params.id);
        if (!c) return null;
        if (c.status === 'fechado') {
          throw new ErroHttp(
            409,
            'Este chamado está encerrado. Use "O problema continua" ou abra um novo chamado.',
          );
        }
        const [novo] = await tx
          .insert(chamadoComentarios)
          .values({
            chamadoId: c.id,
            clienteId: c.clienteId,
            autorId: u.id,
            texto: req.body.texto,
            interno: false,
          })
          .returning({ id: chamadoComentarios.id, criadoEm: chamadoComentarios.criadoEm });
        if (!novo) throw new Error('comment not created');
        await avisarEquipe(tx, c, 'comentario');
        await registrarAuditoria(tx, {
          acao: 'chamado_comentado',
          usuarioId: u.id,
          entidade: 'chamados',
          entidadeId: c.id,
          clienteId: c.clienteId,
          ip: req.ip,
          detalhes: { chamado_id: c.id },
        });
        const resposta: ComentarioPortal = {
          id: novo.id,
          autor: 'Você',
          daEquipe: false,
          texto: req.body.texto,
          criadoEm: novo.criadoEm.toISOString(),
        };
        return resposta;
      });
      if (!r) return naoEncontrado(req, 'chamados', req.params.id);
      return reply.status(201).send(r);
    },
  );

  // ---------- Confirm the solution ----------
  app.post(
    '/api/portal/chamados/:id/confirmar',
    { config: ver, schema: { params: idParamSchema } },
    async (req, reply) => {
      const u = soCliente(req);
      const r = await req.comoUsuario(async (tx) => {
        const c = await doUsuario(tx, u.id, req.params.id);
        if (!c) return null;
        if (c.status !== 'resolvido') {
          throw new ErroHttp(
            409,
            c.status === 'fechado'
              ? 'Este chamado já foi encerrado.'
              : 'Este chamado ainda não foi marcado como resolvido.',
          );
        }
        // The status in the WHERE makes a race (automatic closing, another confirmation) a no-op.
        const fechados = await tx
          .update(chamados)
          .set({ status: 'fechado', fechadoEm: hoje() })
          .where(and(eq(chamados.id, c.id), eq(chamados.status, 'resolvido')))
          .returning({ id: chamados.id });
        if (fechados.length === 0) throw new ErroHttp(409, 'Este chamado já foi encerrado.');
        await tx
          .insert(chamadoEventos)
          .values({ chamadoId: c.id, clienteId: c.clienteId, tipo: 'confirmado', autorId: u.id });
        await registrarAuditoria(tx, {
          acao: 'chamado_confirmado',
          usuarioId: u.id,
          entidade: 'chamados',
          entidadeId: c.id,
          clienteId: c.clienteId,
          ip: req.ip,
          detalhes: { chamado_id: c.id },
        });
        return true;
      });
      if (!r) return naoEncontrado(req, 'chamados', req.params.id);
      return reply.status(204).send();
    },
  );

  // ---------- "O problema continua" ----------
  app.post(
    '/api/portal/chamados/:id/reabrir',
    { config: ver, schema: { params: idParamSchema, body: reabrirPortalSchema } },
    async (req, reply) => {
      const u = soCliente(req);
      const descricao = req.body.descricao;
      const r = await req.comoUsuario(async (tx): Promise<ReaberturaPortalResposta | null> => {
        const c = await doUsuario(tx, u.id, req.params.id);
        if (!c) return null;
        const agora = hoje();
        const dentroDosSeteDias =
          c.status === 'fechado' &&
          c.fechadoEm !== null &&
          agora.getTime() - c.fechadoEm.getTime() < DIAS_REABERTURA * 86_400_000;
        const politica = await politicaParaPortal(
          tx,
          c.clienteId,
          c.urgenciaConfirmada ?? c.urgenciaDeclarada,
        );
        const cal = await carregarCalendarioPortal(tx);

        // 1) The same ticket goes back to work, with the same technician.
        if (c.status === 'resolvido' || dentroDosSeteDias) {
          const novoStatus =
            c.status === 'resolvido' && c.responsavelId ? 'em_atendimento' : 'aberto';
          // The resolution clock restarts now (pauses before a reopening do not count), so
          // the new deadline needs no pause data, which a customer cannot read.
          const voltou = await tx
            .update(chamados)
            .set({
              status: novoStatus,
              reaberturas: c.reaberturas + 1,
              resolvidoEm: null,
              prazoConfirmacao: null,
              fechadoEm: null,
              prazoResolucao: prazoDeResolucao(agora, politica, cal, []),
            })
            .where(and(eq(chamados.id, c.id), eq(chamados.status, c.status)))
            .returning({ id: chamados.id });
          if (voltou.length === 0) {
            throw new ErroHttp(409, 'Este chamado mudou agora há pouco. Atualize a página.');
          }
          await tx.insert(chamadoEventos).values({
            chamadoId: c.id,
            clienteId: c.clienteId,
            tipo: 'reaberto',
            autorId: u.id,
            dados: { motivo: descricao, responsavel_id: c.responsavelId },
          });
          // The description also goes into the conversation, so the team reads it there.
          await tx.insert(chamadoComentarios).values({
            chamadoId: c.id,
            clienteId: c.clienteId,
            autorId: u.id,
            texto: `O problema continua: ${descricao}`,
            interno: false,
          });
          await avisarEquipe(tx, c, 'reaberto');
          await registrarAuditoria(tx, {
            acao: 'chamado_reaberto',
            usuarioId: u.id,
            entidade: 'chamados',
            entidadeId: c.id,
            clienteId: c.clienteId,
            ip: req.ip,
            detalhes: { chamado_id: c.id },
          });
          return { id: c.id, numero: await numeroDe(tx, c), novo: false };
        }

        // 2) Closed for 7 days or more: a NEW ticket, linked to this one.
        if (c.status === 'fechado') {
          if (!c.unidadeId) {
            throw new ErroHttp(
              409,
              'Este chamado é antigo e não pode ser continuado por aqui. Abra um novo chamado.',
            );
          }
          const [novo] = await tx
            .insert(chamados)
            .values({
              clienteId: c.clienteId,
              unidadeId: c.unidadeId,
              setorId: c.setorId,
              maquinaId: c.maquinaId,
              solicitanteId: u.id,
              solicitanteNome: u.nome,
              titulo: c.titulo.slice(0, 80),
              descricao,
              urgenciaDeclarada: c.urgenciaDeclarada,
              categoriaId: c.categoriaId,
              contatoRetorno: c.contatoRetorno,
              chamadoOrigemId: c.id,
              abertoEm: agora,
              prazoPrimeiroAtendimento: prazoDePrimeiroAtendimento(agora, politica),
              prazoResolucao: prazoDeResolucao(agora, politica, cal, []),
            })
            .returning();
          if (!novo) throw new Error('chamado not created');
          await tx.insert(chamadoEventos).values({
            chamadoId: c.id,
            clienteId: c.clienteId,
            tipo: 'reaberto_como_novo',
            autorId: u.id,
            dados: { novo_chamado_id: novo.id, motivo: descricao },
          });
          // A new ticket is a new problem: the team group is told like for any ticket (a
          // critical one is announced as critical), with the allowed content only (number,
          // customer, urgency, title and link; never the description). David, 2026-10-18.
          await notificar(tx, {
            tipo: novo.urgenciaDeclarada === 'critica' ? 'chamado_critico' : 'chamado_novo',
            chamadoId: novo.id,
            clienteId: novo.clienteId,
          });
          // Comments and reopenings of an existing ticket stay out of Telegram; the previous
          // assignee still gets a notice in the panel.
          await avisarEquipe(tx, { ...novo, responsavelId: c.responsavelId }, 'reaberto');
          await registrarAuditoria(tx, {
            acao: 'chamado_reaberto',
            usuarioId: u.id,
            entidade: 'chamados',
            entidadeId: novo.id,
            clienteId: c.clienteId,
            ip: req.ip,
            detalhes: { chamado_id: novo.id },
          });
          return { id: novo.id, numero: await numeroDe(tx, novo), novo: true };
        }

        throw new ErroHttp(409, 'Este chamado ainda está em atendimento.');
      });
      if (!r) return naoEncontrado(req, 'chamados', req.params.id);
      return reply.status(200).send(r);
    },
  );
}
