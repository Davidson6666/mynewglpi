import {
  DIAS_REABERTURA,
  abrirChamadoSchema,
  atribuirSchema,
  chamadoAberto,
  comentarioSchema,
  confirmarSchema,
  encerrarSessaoSchema,
  idParamSchema,
  iniciarSessaoSchema,
  listarChamadosSchema,
  marcoVisitaSchema,
  mudarStatusSchema,
  numeroExibido,
  reabrirSchema,
  resolverSchema,
  urgenciaSchema,
  visitaSchema,
} from '@glpi/shared';
import { and, asc, eq, isNull, notInArray, or, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { auditarLeituraSensivel, naoEncontrado } from '../acesso.js';
import { exigir, usuarioObrigatorio } from '../autorizacao.js';
import type { Tx } from '../db/cliente.js';
import {
  chamadoComentarios,
  chamadoEventos,
  chamados,
  clientes,
  maquinas,
  pausas,
  sessoesRemotas,
  setores,
  unidades,
  usuarioCarteira,
  usuarios,
  visitas,
} from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';
import { notificar } from './notificacoes.js';
import {
  carregarCalendario,
  politicaPara,
  prazoDeConfirmacao,
  prazoDePrimeiroAtendimento,
  prazoDeResolucao,
  recalcularPrazos,
} from './sla.js';

const MSG_FECHADO = 'Este chamado não está aberto.';

type Chamado = typeof chamados.$inferSelect;

async function carregar(tx: Tx, id: string): Promise<Chamado | null> {
  const [c] = await tx.select().from(chamados).where(eq(chamados.id, id));
  return c ?? null;
}

/** First technician action on the ticket (assume, reply, status change, connection). */
async function registrarPrimeiroAtendimento(tx: Tx, c: Chamado, usuarioId: string): Promise<void> {
  if (c.primeiroAtendimentoEm) return;
  await tx.update(chamados).set({ primeiroAtendimentoEm: new Date() }).where(eq(chamados.id, c.id));
  await tx.insert(chamadoEventos).values({
    chamadoId: c.id,
    clienteId: c.clienteId,
    tipo: 'primeiro_atendimento',
    autorId: usuarioId,
  });
}

async function evento(
  tx: Tx,
  c: Chamado,
  autorId: string,
  tipo: (typeof chamadoEventos.$inferInsert)['tipo'],
  dados?: Record<string, unknown>,
) {
  await tx
    .insert(chamadoEventos)
    .values({ chamadoId: c.id, clienteId: c.clienteId, tipo, autorId, dados: dados ?? null });
}

const ORDEM_URGENCIA = sql`case coalesce(${chamados.urgenciaConfirmada}, ${chamados.urgenciaDeclarada})
  when 'critica' then 0 when 'alta' then 1 when 'media' then 2 else 3 end`;

/**
 * "Cliente respondeu" (David, 2026-10-18). When the customer answers a ticket that waits for
 * them, the status does NOT change by itself: that would let the customer control the SLA
 * clock. The team sees this marker instead, and the pause ends only when someone from the
 * team acts. Nothing is stored on the ticket: it is true while the latest public comment of a
 * customer user is newer than the latest action of the team on the ticket (a public reply, a
 * status change, taking the ticket or assigning it; an internal note does not count).
 */
export const CLIENTE_RESPONDEU = sql<boolean>`exists (
  select 1
  from chamado_comentarios cc
  join usuarios uc on uc.id = cc.autor_id
  where cc.chamado_id = ${chamados.id}
    and cc.interno = false
    and uc.tipo = 'cliente'
    and cc.criado_em > coalesce((
      select max(e.criado_em)
      from chamado_eventos e
      join usuarios ue on ue.id = e.autor_id
      where e.chamado_id = ${chamados.id}
        and ue.tipo = 'equipe'
        and (
          e.tipo in ('status_alterado', 'assumido', 'atribuido')
          or (e.tipo = 'comentario' and e.dados ->> 'interno' = 'false')
        )
    ), 'epoch'::timestamptz)
)`;

export function rotasChamados(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const atender = exigir('atender_chamados');

  /** Loads a ticket the user can act on, or ends with 404 (audited when outside portfolio). */
  async function chamadoOu404(req: FastifyRequest, tx: Tx, id: string): Promise<Chamado> {
    const c = await carregar(tx, id);
    if (!c) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
    return c;
  }

  /** Runs an action; when the ticket is not visible, audits the attempt and answers 404. */
  async function agir<T>(
    req: FastifyRequest,
    id: string,
    fn: (tx: Tx, c: Chamado) => Promise<T>,
  ): Promise<T> {
    const r = await req.comoUsuario(async (tx) => {
      const c = await carregar(tx, id);
      return c ? { ok: true as const, valor: await fn(tx, c) } : { ok: false as const };
    });
    if (!r.ok) return naoEncontrado(req, 'chamados', id);
    return r.valor;
  }

  // ---------- Queue ----------
  app.get(
    '/api/chamados',
    { config: exigir('ver_chamados'), schema: { querystring: listarChamadosSchema } },
    async (req) => {
      const u = usuarioObrigatorio(req);
      // Customers use /api/portal/* (docs/etapa-4.md, step 7): this queue is the team's.
      if (u.tipo !== 'equipe') throw new ErroHttp(403, MENSAGENS.semPermissao);
      const { filtro, encerrados, clienteId, maquinaId } = req.query;
      const f: SQL[] = [];
      if (!encerrados) f.push(notInArray(chamados.status, ['resolvido', 'fechado']));
      if (clienteId) f.push(eq(chamados.clienteId, clienteId));
      if (maquinaId) f.push(eq(chamados.maquinaId, maquinaId));
      if (filtro === 'sem_responsavel') f.push(isNull(chamados.responsavelId));
      if (filtro === 'meus') f.push(eq(chamados.responsavelId, u.id));
      if (filtro === 'minha_carteira') {
        f.push(
          sql`${chamados.clienteId} in (select ${usuarioCarteira.clienteId} from ${usuarioCarteira} where ${usuarioCarteira.usuarioId} = ${u.id})`,
        );
      }
      if (filtro === 'atrasados') {
        const atraso = or(
          and(
            isNull(chamados.primeiroAtendimentoEm),
            sql`${chamados.prazoPrimeiroAtendimento} < now()`,
          ),
          sql`${chamados.prazoResolucao} < now()`,
        );
        if (atraso) f.push(atraso);
      }
      return req.comoUsuario((tx) =>
        tx
          .select({
            id: chamados.id,
            numero: chamados.numero,
            codigoCliente: clientes.codigoCliente,
            cliente: clientes.razaoSocial,
            titulo: chamados.titulo,
            urgenciaDeclarada: chamados.urgenciaDeclarada,
            urgenciaConfirmada: chamados.urgenciaConfirmada,
            status: chamados.status,
            responsavel: usuarios.nome,
            responsavelId: chamados.responsavelId,
            abertoEm: chamados.abertoEm,
            primeiroAtendimentoEm: chamados.primeiroAtendimentoEm,
            prazoPrimeiroAtendimento: chamados.prazoPrimeiroAtendimento,
            prazoResolucao: chamados.prazoResolucao,
            maquina: maquinas.nome,
            clienteRespondeu: CLIENTE_RESPONDEU,
          })
          .from(chamados)
          .innerJoin(clientes, eq(clientes.id, chamados.clienteId))
          .leftJoin(usuarios, eq(usuarios.id, chamados.responsavelId))
          .leftJoin(maquinas, eq(maquinas.id, chamados.maquinaId))
          .where(and(...f))
          .orderBy(ORDEM_URGENCIA, asc(chamados.abertoEm))
          .limit(500),
      );
    },
  );

  // ---------- Open (by the team, on behalf of a customer) ----------
  app.post(
    '/api/chamados',
    { config: exigir('abrir_chamados'), schema: { body: abrirChamadoSchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      if (u.tipo !== 'equipe') throw new ErroHttp(403, MENSAGENS.semPermissao);
      const b = req.body;
      const c = await req.comoUsuario(async (tx) => {
        const [cliente] = await tx
          .select({ id: clientes.id })
          .from(clientes)
          .where(eq(clientes.id, b.clienteId));
        if (!cliente) throw new ErroHttp(404, 'Cliente não encontrado.');
        // A machine implies its unit; a sector requires a unit.
        let unidadeId = b.unidadeId;
        if (b.maquinaId) {
          const [m] = await tx.select().from(maquinas).where(eq(maquinas.id, b.maquinaId));
          if (!m || m.clienteId !== b.clienteId)
            throw new ErroHttp(400, 'A máquina não pertence a este cliente.');
          unidadeId ??= m.unidadeId;
        }
        const abertoEm = new Date();
        const politica = await politicaPara(tx, b.clienteId, b.urgenciaDeclarada);
        const cal = await carregarCalendario(tx);
        const [novo] = await tx
          .insert(chamados)
          .values({
            ...b,
            unidadeId,
            abertoEm,
            prazoPrimeiroAtendimento: prazoDePrimeiroAtendimento(abertoEm, politica),
            prazoResolucao: prazoDeResolucao(abertoEm, politica, cal, []),
          })
          .returning();
        if (!novo) throw new Error('chamado not created');
        await notificar(tx, {
          tipo: b.urgenciaDeclarada === 'critica' ? 'chamado_critico' : 'chamado_novo',
          chamadoId: novo.id,
          clienteId: novo.clienteId,
        });
        return novo;
      });
      return reply.status(201).send({ id: c.id, numero: c.numero });
    },
  );

  // ---------- Detail ----------
  app.get(
    '/api/chamados/:id',
    { config: exigir('ver_chamados'), schema: { params: idParamSchema } },
    async (req) => {
      const u = usuarioObrigatorio(req);
      // Customers use /api/portal/chamados/:id, which translates statuses and hides the team.
      if (u.tipo !== 'equipe') throw new ErroHttp(403, MENSAGENS.semPermissao);
      const equipe = true;
      const r = await req.comoUsuario(async (tx) => {
        const [c] = await tx
          .select({
            chamado: chamados,
            cliente: {
              id: clientes.id,
              nome: clientes.razaoSocial,
              codigo: clientes.codigoCliente,
            },
            unidade: unidades.nome,
            setor: setores.nome,
            maquina: {
              id: maquinas.id,
              nome: maquinas.nome,
              temAnydesk: sql<boolean>`${maquinas.anydeskId} is not null`,
              modoAcessoPadrao: maquinas.modoAcessoPadrao,
            },
            responsavel: usuarios.nome,
            clienteRespondeu: CLIENTE_RESPONDEU,
            // Opened on the portal of a computer: the name in "Quem pediu" was told by the person, not proven.
            viaComputador: sql<boolean>`coalesce((select true from ${usuarios} s where s.id = ${chamados.solicitanteId} and s.maquina_id is not null), false)`,
          })
          .from(chamados)
          .innerJoin(clientes, eq(clientes.id, chamados.clienteId))
          .leftJoin(unidades, eq(unidades.id, chamados.unidadeId))
          .leftJoin(setores, eq(setores.id, chamados.setorId))
          .leftJoin(maquinas, eq(maquinas.id, chamados.maquinaId))
          .leftJoin(usuarios, eq(usuarios.id, chamados.responsavelId))
          .where(eq(chamados.id, req.params.id));
        if (!c) return null;
        const autores = sql<string>`(select nome from ${usuarios} x where x.id = autor_id)`;
        const comentarios = await tx
          .select({
            id: chamadoComentarios.id,
            texto: chamadoComentarios.texto,
            interno: chamadoComentarios.interno,
            autor: sql<string>`(select nome from ${usuarios} x where x.id = ${chamadoComentarios.autorId})`,
            criadoEm: chamadoComentarios.criadoEm,
          })
          .from(chamadoComentarios)
          .where(eq(chamadoComentarios.chamadoId, c.chamado.id))
          .orderBy(asc(chamadoComentarios.criadoEm));
        // RLS returns nothing of the following to customer users.
        const eventos = await tx
          .select({
            id: chamadoEventos.id,
            tipo: chamadoEventos.tipo,
            dados: chamadoEventos.dados,
            autor: autores,
            criadoEm: chamadoEventos.criadoEm,
          })
          .from(chamadoEventos)
          .where(eq(chamadoEventos.chamadoId, c.chamado.id))
          .orderBy(asc(chamadoEventos.criadoEm));
        const sessoes = await tx
          .select({
            id: sessoesRemotas.id,
            tecnicoId: sessoesRemotas.tecnicoId,
            tecnico: sql<string>`(select nome from ${usuarios} x where x.id = ${sessoesRemotas.tecnicoId})`,
            modo: sessoesRemotas.modo,
            pessoaAceitouNome: sessoesRemotas.pessoaAceitouNome,
            iniciadaEm: sessoesRemotas.iniciadaEm,
            encerradaEm: sessoesRemotas.encerradaEm,
            resultado: sessoesRemotas.resultado,
            confirmadaPeloAgente: sessoesRemotas.confirmadaPeloAgente,
          })
          .from(sessoesRemotas)
          .where(eq(sessoesRemotas.chamadoId, c.chamado.id))
          .orderBy(asc(sessoesRemotas.iniciadaEm));
        const vs = await tx
          .select({
            id: visitas.id,
            tecnico: sql<string>`(select nome from ${usuarios} x where x.id = ${visitas.tecnicoId})`,
            agendadaPara: visitas.agendadaPara,
            saidaEm: visitas.saidaEm,
            chegadaEm: visitas.chegadaEm,
            retornoEm: visitas.retornoEm,
            observacoes: visitas.observacoes,
          })
          .from(visitas)
          .where(eq(visitas.chamadoId, c.chamado.id));
        const ps = await tx
          .select({ id: pausas.id, motivo: pausas.motivo, inicio: pausas.inicio, fim: pausas.fim })
          .from(pausas)
          .where(eq(pausas.chamadoId, c.chamado.id))
          .orderBy(asc(pausas.inicio));
        return { c, comentarios, eventos, sessoes, visitas: vs, pausas: ps };
      });
      if (!r) return naoEncontrado(req, 'chamados', req.params.id);
      const { c } = r;

      // Sessions of other technicians are a sensitive read.
      if (r.sessoes.some((s) => s.tecnicoId !== u.id)) {
        await auditarLeituraSensivel(req, {
          campo: 'sessoes_remotas',
          chamadoId: c.chamado.id,
          clienteId: c.cliente.id,
        });
      }

      const base = {
        id: c.chamado.id,
        numero: c.chamado.numero,
        numeroExibido: numeroExibido(c.cliente.codigo, c.chamado.numero),
        cliente: c.cliente,
        unidade: c.chamado.unidadeId ? { id: c.chamado.unidadeId, nome: c.unidade } : null,
        setor: c.chamado.setorId ? { id: c.chamado.setorId, nome: c.setor } : null,
        titulo: c.chamado.titulo,
        descricao: c.chamado.descricao,
        urgenciaDeclarada: c.chamado.urgenciaDeclarada,
        urgenciaConfirmada: c.chamado.urgenciaConfirmada,
        status: c.chamado.status,
        abertoEm: c.chamado.abertoEm,
        resolvidoEm: c.chamado.resolvidoEm,
        fechadoEm: c.chamado.fechadoEm,
        resumoSolucao: c.chamado.resumoSolucao,
      };
      if (!equipe) {
        // Customer API: public comments only, and without the `interno` field.
        return {
          ...base,
          comentarios: r.comentarios
            .filter((x) => !x.interno)
            .map(({ interno: _i, ...resto }) => resto),
        };
      }
      return {
        ...base,
        maquina: c.chamado.maquinaId ? c.maquina : null,
        solicitanteNome: c.chamado.solicitanteNome,
        viaComputador: c.viaComputador,
        // The other phone or extension the customer typed on the portal form (step 8): the team needs it
        // to call back. Customers never get this route (it is closed to them).
        contatoRetorno: c.chamado.contatoRetorno,
        responsavel: c.chamado.responsavelId
          ? { id: c.chamado.responsavelId, nome: c.responsavel }
          : null,
        primeiroAtendimentoEm: c.chamado.primeiroAtendimentoEm,
        prazoPrimeiroAtendimento: c.chamado.prazoPrimeiroAtendimento,
        prazoResolucao: c.chamado.prazoResolucao,
        prazoConfirmacao: c.chamado.prazoConfirmacao,
        reaberturas: c.chamado.reaberturas,
        clienteRespondeu: c.clienteRespondeu,
        chamadoOrigemId: c.chamado.chamadoOrigemId,
        comentarios: r.comentarios,
        eventos: r.eventos,
        sessoes: r.sessoes,
        visitas: r.visitas,
        pausas: r.pausas,
      };
    },
  );

  // ---------- Assign ----------
  app.post(
    '/api/chamados/:id/assumir',
    { config: atender, schema: { params: idParamSchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      await agir(req, req.params.id, async (tx, c) => {
        if (!chamadoAberto(c.status)) throw new ErroHttp(400, MSG_FECHADO);
        await tx
          .update(chamados)
          .set({
            responsavelId: u.id,
            ...(c.status === 'aberto' ? { status: 'em_atendimento' as const } : {}),
          })
          .where(eq(chamados.id, c.id));
        await evento(tx, c, u.id, 'assumido', { responsavel_id: u.id, de: c.responsavelId });
        await registrarPrimeiroAtendimento(tx, c, u.id);
      });
      return reply.status(204).send();
    },
  );

  app.post(
    '/api/chamados/:id/atribuir',
    {
      config: exigir('atribuir_chamados'),
      schema: { params: idParamSchema, body: atribuirSchema },
    },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      await agir(req, req.params.id, async (tx, c) => {
        if (!chamadoAberto(c.status)) throw new ErroHttp(400, MSG_FECHADO);
        const [alvo] = await tx
          .select()
          .from(usuarios)
          .where(
            and(
              eq(usuarios.id, req.body.responsavelId),
              eq(usuarios.tipo, 'equipe'),
              eq(usuarios.ativo, true),
            ),
          );
        if (!alvo) throw new ErroHttp(400, 'Escolha um técnico ativo da equipe.');
        await tx.update(chamados).set({ responsavelId: alvo.id }).where(eq(chamados.id, c.id));
        await evento(tx, c, u.id, 'atribuido', { responsavel_id: alvo.id, de: c.responsavelId });
        await notificar(tx, {
          tipo: 'atribuido',
          chamadoId: c.id,
          clienteId: c.clienteId,
          destinatarios: [alvo.id],
        });
      });
      return reply.status(204).send();
    },
  );

  // ---------- Status (pause / resume) ----------
  app.post(
    '/api/chamados/:id/status',
    { config: atender, schema: { params: idParamSchema, body: mudarStatusSchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      await agir(req, req.params.id, async (tx, c) => {
        // Invalid transitions are rejected by the database trigger (mapped to a message).
        await tx.update(chamados).set({ status: req.body.status }).where(eq(chamados.id, c.id));
        await registrarPrimeiroAtendimento(tx, c, u.id);
        await recalcularPrazos(tx, c.id);
      });
      return reply.status(204).send();
    },
  );

  // ---------- Urgency ----------
  app.post(
    '/api/chamados/:id/urgencia',
    { config: atender, schema: { params: idParamSchema, body: urgenciaSchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      await agir(req, req.params.id, async (tx, c) => {
        const atual = c.urgenciaConfirmada ?? c.urgenciaDeclarada;
        const { urgencia, motivo } = req.body;
        if (urgencia !== atual && !motivo) {
          throw new ErroHttp(400, 'Explique o motivo da mudança de urgência.', {
            campos: { motivo: 'Explique o motivo da mudança de urgência.' },
          });
        }
        await tx
          .update(chamados)
          .set({ urgenciaConfirmada: urgencia })
          .where(eq(chamados.id, c.id));
        await evento(
          tx,
          c,
          u.id,
          urgencia === atual ? 'urgencia_confirmada' : 'urgencia_alterada',
          urgencia === atual ? { urgencia } : { de: atual, para: urgencia, motivo },
        );
        await registrarPrimeiroAtendimento(tx, c, u.id);
        await recalcularPrazos(tx, c.id);
      });
      return reply.status(204).send();
    },
  );

  // ---------- Comments (no editing) ----------
  app.post(
    '/api/chamados/:id/comentarios',
    { config: atender, schema: { params: idParamSchema, body: comentarioSchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      await agir(req, req.params.id, async (tx, c) => {
        const [novo] = await tx
          .insert(chamadoComentarios)
          .values({
            chamadoId: c.id,
            clienteId: c.clienteId,
            autorId: u.id,
            texto: req.body.texto,
            interno: req.body.interno,
          })
          .returning({ id: chamadoComentarios.id });
        await evento(tx, c, u.id, 'comentario', {
          comentario_id: novo?.id,
          interno: req.body.interno,
        });
        // A reply to the customer counts as first response; internal notes do not.
        if (!req.body.interno) await registrarPrimeiroAtendimento(tx, c, u.id);
        if (c.responsavelId && c.responsavelId !== u.id) {
          await notificar(tx, {
            tipo: 'comentario',
            chamadoId: c.id,
            clienteId: c.clienteId,
            destinatarios: [c.responsavelId],
          });
        }
      });
      return reply.status(201).send();
    },
  );

  // ---------- Resolve, confirm, reopen ----------
  app.post(
    '/api/chamados/:id/resolver',
    { config: atender, schema: { params: idParamSchema, body: resolverSchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      await agir(req, req.params.id, async (tx, c) => {
        const agora = new Date();
        const cal = await carregarCalendario(tx);
        await tx
          .update(chamados)
          .set({
            status: 'resolvido',
            resumoSolucao: req.body.resumo,
            resolvidoEm: agora,
            prazoConfirmacao: prazoDeConfirmacao(agora, cal),
          })
          .where(eq(chamados.id, c.id));
        await evento(tx, c, u.id, 'resolvido');
        await registrarPrimeiroAtendimento(tx, c, u.id);
      });
      return reply.status(204).send();
    },
  );

  // In stage 3 the team records the customer's confirmation (the portal comes in stage 4).
  app.post(
    '/api/chamados/:id/confirmar',
    { config: atender, schema: { params: idParamSchema, body: confirmarSchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      await agir(req, req.params.id, async (tx, c) => {
        if (c.status !== 'resolvido')
          throw new ErroHttp(400, 'Só um chamado resolvido pode ser confirmado.');
        await tx
          .update(chamados)
          .set({ status: 'fechado', fechadoEm: new Date() })
          .where(eq(chamados.id, c.id));
        await evento(
          tx,
          c,
          u.id,
          'confirmado',
          req.body.observacao ? { observacao: req.body.observacao } : undefined,
        );
      });
      return reply.status(204).send();
    },
  );

  // "The problem continues": same technician within 7 days of closing; afterwards a new
  // ticket linked to the old one.
  app.post(
    '/api/chamados/:id/reabrir',
    { config: atender, schema: { params: idParamSchema, body: reabrirSchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      const r = await agir(req, req.params.id, async (tx, c) => {
        if (c.status !== 'resolvido' && c.status !== 'fechado') {
          throw new ErroHttp(400, 'Este chamado ainda está aberto.');
        }
        const limite = Date.now() - DIAS_REABERTURA * 86_400_000;
        if (c.status === 'resolvido' || (c.fechadoEm && c.fechadoEm.getTime() >= limite)) {
          await tx
            .update(chamados)
            .set({
              // docs/etapa-4.md: a resolved ticket goes back to the same technician; a closed
              // one (within 7 days) reopens as aberto, still with the same technician.
              status: c.status === 'resolvido' && c.responsavelId ? 'em_atendimento' : 'aberto',
              reaberturas: c.reaberturas + 1,
              resolvidoEm: null,
              prazoConfirmacao: null,
              fechadoEm: null,
            })
            .where(eq(chamados.id, c.id));
          await evento(tx, c, u.id, 'reaberto', {
            motivo: req.body.motivo,
            responsavel_id: c.responsavelId,
          });
          await recalcularPrazos(tx, c.id);
          return { id: c.id, novo: false };
        }
        const abertoEm = new Date();
        const politica = await politicaPara(
          tx,
          c.clienteId,
          c.urgenciaConfirmada ?? c.urgenciaDeclarada,
        );
        const cal = await carregarCalendario(tx);
        const [novo] = await tx
          .insert(chamados)
          .values({
            clienteId: c.clienteId,
            unidadeId: c.unidadeId,
            setorId: c.setorId,
            maquinaId: c.maquinaId,
            solicitanteId: c.solicitanteId,
            solicitanteNome: c.solicitanteNome,
            titulo: c.titulo,
            descricao: req.body.motivo,
            urgenciaDeclarada: c.urgenciaConfirmada ?? c.urgenciaDeclarada,
            chamadoOrigemId: c.id,
            abertoEm,
            prazoPrimeiroAtendimento: prazoDePrimeiroAtendimento(abertoEm, politica),
            prazoResolucao: prazoDeResolucao(abertoEm, politica, cal, []),
          })
          .returning();
        if (!novo) throw new Error('chamado not created');
        await evento(tx, c, u.id, 'reaberto_como_novo', {
          novo_chamado_id: novo.id,
          motivo: req.body.motivo,
        });
        await notificar(tx, {
          tipo: 'chamado_novo',
          chamadoId: novo.id,
          clienteId: novo.clienteId,
        });
        return { id: novo.id, novo: true };
      });
      return reply.status(200).send(r);
    },
  );

  // ---------- Visits ----------
  app.post(
    '/api/chamados/:id/visitas',
    { config: atender, schema: { params: idParamSchema, body: visitaSchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      await agir(req, req.params.id, async (tx, c) => {
        if (!chamadoAberto(c.status)) throw new ErroHttp(400, MSG_FECHADO);
        const [v] = await tx
          .insert(visitas)
          .values({
            chamadoId: c.id,
            clienteId: c.clienteId,
            tecnicoId: u.id,
            agendadaPara: new Date(req.body.agendadaPara),
            observacoes: req.body.observacoes,
          })
          .returning({ id: visitas.id });
        if (c.status !== 'visita_agendada') {
          await tx.update(chamados).set({ status: 'visita_agendada' }).where(eq(chamados.id, c.id));
        }
        await evento(tx, c, u.id, 'visita_registrada', { visita_id: v?.id, marco: 'agendada' });
        await registrarPrimeiroAtendimento(tx, c, u.id);
        await recalcularPrazos(tx, c.id);
      });
      return reply.status(201).send();
    },
  );

  app.post(
    '/api/visitas/:id/marco',
    { config: atender, schema: { params: idParamSchema, body: marcoVisitaSchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      await req.comoUsuario(async (tx) => {
        const [v] = await tx.select().from(visitas).where(eq(visitas.id, req.params.id));
        if (!v) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
        const c = await chamadoOu404(req, tx, v.chamadoId);
        const agora = new Date();
        const campo = { saida: 'saidaEm', chegada: 'chegadaEm', retorno: 'retornoEm' } as const;
        await tx
          .update(visitas)
          .set({
            [campo[req.body.marco]]: agora,
            ...(req.body.observacoes ? { observacoes: req.body.observacoes } : {}),
          })
          .where(eq(visitas.id, v.id));
        // Starting the visit takes the ticket back to "em atendimento".
        if (req.body.marco === 'saida' && c.status === 'visita_agendada') {
          await tx.update(chamados).set({ status: 'em_atendimento' }).where(eq(chamados.id, c.id));
          await recalcularPrazos(tx, c.id);
        }
        await evento(tx, c, u.id, 'visita_registrada', { visita_id: v.id, marco: req.body.marco });
      });
      return reply.status(204).send();
    },
  );

  // ---------- Remote sessions ----------
  app.post(
    '/api/chamados/:id/sessoes',
    {
      config: exigir('conectar_remoto'),
      schema: { params: idParamSchema, body: iniciarSessaoSchema },
    },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      const r = await agir(req, req.params.id, async (tx, c) => {
        if (!chamadoAberto(c.status))
          throw new ErroHttp(400, 'Só é possível conectar dentro de um chamado aberto.');
        if (!c.maquinaId) throw new ErroHttp(400, 'Este chamado não tem máquina vinculada.');
        const [m] = await tx.select().from(maquinas).where(eq(maquinas.id, c.maquinaId));
        if (!m?.anydeskId) throw new ErroHttp(400, 'A máquina não tem ID do AnyDesk cadastrado.');
        const [s] = await tx
          .insert(sessoesRemotas)
          .values({
            chamadoId: c.id,
            maquinaId: m.id,
            tecnicoId: u.id,
            clienteId: c.clienteId,
            modo: req.body.modo,
            pessoaAceitouNome: req.body.pessoaAceitouNome,
          })
          .returning({ id: sessoesRemotas.id });
        await evento(tx, c, u.id, 'sessao_iniciada', { sessao_id: s?.id, modo: req.body.modo });
        if (req.body.modo !== m.modoAcessoPadrao) {
          await evento(tx, c, u.id, 'modo_acesso_alterado', {
            de: m.modoAcessoPadrao,
            para: req.body.modo,
            sessao_id: s?.id,
          });
        }
        await registrarPrimeiroAtendimento(tx, c, u.id);
        return {
          sessaoId: s?.id ?? '',
          anydeskId: m.anydeskId,
          maquinaId: m.id,
          clienteId: c.clienteId,
        };
      });
      await auditarLeituraSensivel(req, {
        campo: 'anydesk_id',
        maquinaId: r.maquinaId,
        clienteId: r.clienteId,
      });
      return reply.status(201).send({ sessaoId: r.sessaoId, link: `anydesk://${r.anydeskId}` });
    },
  );

  app.post(
    '/api/sessoes/:id/encerrar',
    {
      config: exigir('conectar_remoto', 'atribuir_chamados'),
      schema: { params: idParamSchema, body: encerrarSessaoSchema },
    },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      await req.comoUsuario(async (tx) => {
        const [s] = await tx
          .select()
          .from(sessoesRemotas)
          .where(eq(sessoesRemotas.id, req.params.id));
        if (!s) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
        if (s.resultado !== 'tentativa') throw new ErroHttp(400, 'Esta sessão já foi encerrada.');
        const [atualizada] = await tx
          .update(sessoesRemotas)
          .set({ resultado: req.body.resultado, encerradaEm: new Date() })
          .where(eq(sessoesRemotas.id, s.id))
          .returning({ id: sessoesRemotas.id });
        if (!atualizada) throw new ErroHttp(403, MENSAGENS.semPermissao);
        const c = await chamadoOu404(req, tx, s.chamadoId);
        // Without the agent, the end time is the one informed by the technician.
        await evento(tx, c, u.id, 'sessao_encerrada', {
          sessao_id: s.id,
          resultado: req.body.resultado,
          fim_informado_pelo_tecnico: true,
        });
      });
      return reply.status(204).send();
    },
  );

  // Team members who can take tickets (assignment list).
  app.get('/api/tecnicos', { config: exigir('atribuir_chamados') }, async (req) =>
    req.comoUsuario(async (tx) => {
      const r = await tx.execute<{ id: string; nome: string }>(sql`
        select u.id, u.nome from usuarios u
        where u.ativo and u.tipo = 'equipe'
          and exists (
            select 1 from usuario_perfis up
            join perfil_permissoes pp on pp.perfil_id = up.perfil_id
            join permissoes p on p.id = pp.permissao_id
            where up.usuario_id = u.id and p.codigo = 'atender_chamados'
          )
        order by u.nome`);
      return r.rows;
    }),
  );
}
