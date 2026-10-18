// Portal, step 11 (docs/etapa-4.md): the customer's bell and e-mail preferences.
//
// The notices themselves are written by the database (trigger `chamado_avisar_cliente`), so no
// route can skip or widen who is told. Here the customer only reads their OWN panel notices
// (RLS plus an explicit filter), marks them as read, and chooses which e-mails they want.
import {
  TIPOS_AVISO_PORTAL,
  idParamSchema,
  numeroExibido,
  preferenciasAvisoSchema,
  textoAvisoPortal,
  type AvisoPortal,
  type AvisosPortal,
  type PreferenciasAvisoPortal,
} from '@glpi/shared';
import { and, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { exigirCliente } from '../autorizacao.js';
import { chamados, clientes, notificacoes, preferenciasAviso } from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';
import { escopo, soCliente } from './rotas.js';

const LIMITE_AVISOS = 30;

/** The user's own panel notices about tickets (never the team's, never another customer's). */
const meusAvisos = (usuarioId: string) =>
  and(
    eq(notificacoes.destinatarioId, usuarioId),
    eq(notificacoes.canal, 'painel'),
    inArray(notificacoes.tipo, [...TIPOS_AVISO_PORTAL]),
  );

export function rotasPortalAvisos(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const ver = exigirCliente('ver_chamados');

  app.get('/api/portal/avisos', { config: ver }, async (req): Promise<AvisosPortal> => {
    const u = soCliente(req);
    return req.comoUsuario(async (tx) => {
      // Only notices about tickets the user can still see: the list and the unread counter
      // come from the same set, so the counter never reveals a hidden ticket.
      const visiveis = and(meusAvisos(u.id), await escopo(tx, u.id));
      const linhas = await tx
        .select({
          id: notificacoes.id,
          tipo: notificacoes.tipo,
          detalhe: notificacoes.detalhe,
          criadoEm: notificacoes.criadaEm,
          lidoEm: notificacoes.lidaEm,
          chamadoId: chamados.id,
          numero: chamados.numero,
          codigoCliente: clientes.codigoCliente,
        })
        .from(notificacoes)
        .innerJoin(chamados, eq(chamados.id, notificacoes.referenciaId))
        .innerJoin(clientes, eq(clientes.id, chamados.clienteId))
        .where(visiveis)
        .orderBy(desc(notificacoes.criadaEm))
        .limit(LIMITE_AVISOS);
      const [nao] = await tx
        .select({ n: count() })
        .from(notificacoes)
        .innerJoin(chamados, eq(chamados.id, notificacoes.referenciaId))
        .where(and(visiveis, isNull(notificacoes.lidaEm)));
      const avisos: AvisoPortal[] = [];
      for (const l of linhas) {
        if (l.tipo !== 'status_alterado' && l.tipo !== 'comentario') continue;
        avisos.push({
          id: l.id,
          tipo: l.tipo,
          texto: textoAvisoPortal(l.tipo, l.detalhe),
          chamadoId: l.chamadoId,
          numero: numeroExibido(l.codigoCliente, l.numero),
          criadoEm: l.criadoEm.toISOString(),
          lido: l.lidoEm !== null,
        });
      }
      return { naoLidos: nao?.n ?? 0, avisos };
    });
  });

  app.post('/api/portal/avisos/lidas', { config: ver }, async (req, reply) => {
    const u = soCliente(req);
    await req.comoUsuario((tx) =>
      tx
        .update(notificacoes)
        .set({ lidaEm: sql`now()` })
        .where(and(meusAvisos(u.id), isNull(notificacoes.lidaEm))),
    );
    return reply.status(204).send();
  });

  app.post(
    '/api/portal/avisos/:id/lida',
    { config: ver, schema: { params: idParamSchema } },
    async (req, reply) => {
      const u = soCliente(req);
      await req.comoUsuario(async (tx) => {
        const [meu] = await tx
          .select({ id: notificacoes.id })
          .from(notificacoes)
          .where(and(eq(notificacoes.id, req.params.id), meusAvisos(u.id)));
        // Another person's notice and an unknown one answer the same.
        if (!meu) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
        await tx
          .update(notificacoes)
          .set({ lidaEm: sql`now()` })
          .where(and(eq(notificacoes.id, meu.id), isNull(notificacoes.lidaEm)));
      });
      return reply.status(204).send();
    },
  );

  // ---------- E-mail preferences ----------
  app.get(
    '/api/portal/preferencias-aviso',
    { config: ver },
    async (req): Promise<PreferenciasAvisoPortal> => {
      const u = soCliente(req);
      return req.comoUsuario(async (tx) => {
        const [p] = await tx
          .select({
            emailStatus: preferenciasAviso.emailStatus,
            emailResposta: preferenciasAviso.emailResposta,
            avisosEquipe: preferenciasAviso.avisosEquipe,
          })
          .from(preferenciasAviso)
          .where(eq(preferenciasAviso.usuarioId, u.id));
        // No row: the two e-mail switches on, the customer manager's team notices off.
        return p ?? { emailStatus: true, emailResposta: true, avisosEquipe: false };
      });
    },
  );

  app.put(
    '/api/portal/preferencias-aviso',
    { config: ver, schema: { body: preferenciasAvisoSchema } },
    async (req): Promise<PreferenciasAvisoPortal> => {
      const u = soCliente(req);
      const novas = req.body;
      await req.comoUsuario((tx) =>
        tx
          .insert(preferenciasAviso)
          .values({ usuarioId: u.id, ...novas })
          .onConflictDoUpdate({
            target: preferenciasAviso.usuarioId,
            set: { ...novas, atualizadoEm: sql`now()` },
          }),
      );
      return novas;
    },
  );
}
