// Customer manager manages the own team (docs/etapa-4.md, step 6). This is the step with the
// highest privilege-escalation risk, because it creates and removes accounts. Rules:
//  - the profile of an invited colleague is ALWAYS `cliente`, chosen by the server; the body
//    has no profile field and unknown keys are refused;
//  - units come only from the manager's own released units; customer only from the ones the
//    person manages (RLS on `convites` enforces the same, independently of this code);
//  - the answer to an invitation is identical whether or not the e-mail already has an
//    account (anywhere: team, this customer or another one). Both cases do the same work;
//    only the e-mail differs, and it goes to the address owner, never to the inviter;
//  - deactivation goes through gestor_desativar_usuario(), which refuses oneself, another
//    manager, the team, accounts of other customers and accounts shared with other customers;
//  - every denial answers the same 404.
import {
  LIMITE_CONVITES_POR_DIA,
  LIMITE_CONVITES_POR_HORA,
  MSG_CONVITE_COLEGA,
  convidarColegaSchema,
  gestorDoClienteSchema,
  idParamSchema,
} from '@glpi/shared';
import { and, asc, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { naoEncontrado } from '../acesso.js';
import { registrarAuditoria } from '../auditoria.js';
import { exigir, exigirCliente, usuarioObrigatorio } from '../autorizacao.js';
import {
  clientes,
  convites,
  perfis,
  unidades,
  usuarioCliente,
  usuarioClienteUnidades,
  usuarios,
} from '../db/schema.js';
import { avisarContaDesativada } from '../email/avisar-acesso.js';
import { emailConvite, emailConviteJaTemConta } from '../email/modelos.js';
import { ErroHttp, MENSAGENS } from '../erros.js';
import { gerarToken, hashToken } from '../seguranca/tokens.js';

export function rotasEquipeCliente(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { config, mailer } = app.deps;
  const gerir = exigirCliente('gerenciar_equipe_cliente');

  // ---------- "Minha equipe": members, pending invitations and my units ----------
  app.get('/api/equipe-cliente', { config: gerir }, async (req) => {
    const u = usuarioObrigatorio(req);
    return req.comoUsuario(async (tx) => {
      const meus = await tx
        .select({ id: clientes.id, nome: clientes.razaoSocial })
        .from(usuarioCliente)
        .innerJoin(clientes, eq(clientes.id, usuarioCliente.clienteId))
        .where(and(eq(usuarioCliente.usuarioId, u.id), eq(usuarioCliente.eGestorDoCliente, true)))
        .orderBy(asc(clientes.razaoSocial));

      const resultado = [];
      for (const c of meus) {
        // Under RLS: only the units released to this manager.
        const minhasUnidades = await tx
          .select({ id: unidades.id, nome: unidades.nome })
          .from(unidades)
          .where(and(eq(unidades.clienteId, c.id), eq(unidades.ativo, true)))
          .orderBy(asc(unidades.nome));
        const nomeDaUnidade = new Map(minhasUnidades.map((x) => [x.id, x.nome]));

        const membros = await tx
          .select({
            id: usuarios.id,
            nome: usuarios.nome,
            email: usuarios.email,
            ativo: usuarios.ativo,
            ultimoLoginEm: usuarios.ultimoLoginEm,
            eGestor: usuarioCliente.eGestorDoCliente,
          })
          .from(usuarioCliente)
          .innerJoin(usuarios, eq(usuarios.id, usuarioCliente.usuarioId))
          .where(
            and(
              eq(usuarioCliente.clienteId, c.id),
              eq(usuarios.tipo, 'cliente'),
              isNull(usuarios.maquinaId),
            ),
          )
          .orderBy(asc(usuarios.nome));
        const vinculos = await tx
          .select({
            usuarioId: usuarioClienteUnidades.usuarioId,
            unidadeId: usuarioClienteUnidades.unidadeId,
          })
          .from(usuarioClienteUnidades)
          .where(eq(usuarioClienteUnidades.clienteId, c.id));

        const pendentes = await tx
          .select({
            id: convites.id,
            email: convites.email,
            unidadeIds: convites.unidadeIds,
            criadoEm: convites.criadoEm,
            expiraEm: convites.expiraEm,
          })
          .from(convites)
          .where(
            and(
              eq(convites.clienteId, c.id),
              isNull(convites.usadoEm),
              gt(convites.expiraEm, sql`now()`),
            ),
          )
          .orderBy(desc(convites.criadoEm));

        // Only names of units the manager can see; ids of other units never leave the API.
        const nomes = (ids: string[]) =>
          ids.flatMap((id) => {
            const n = nomeDaUnidade.get(id);
            return n ? [{ id, nome: n }] : [];
          });
        resultado.push({
          cliente: c,
          unidades: minhasUnidades,
          membros: membros.map((m) => ({
            ...m,
            unidades: nomes(vinculos.filter((v) => v.usuarioId === m.id).map((v) => v.unidadeId)),
            // A hint for the screen only; gestor_desativar_usuario() decides.
            podeDesativar: m.ativo && !m.eGestor && m.id !== u.id,
          })),
          convitesPendentes: pendentes.map((p) => ({
            id: p.id,
            email: p.email,
            unidades: nomes(p.unidadeIds),
            criadoEm: p.criadoEm,
            expiraEm: p.expiraEm,
          })),
        });
      }
      return resultado;
    });
  });

  // ---------- Invite a colleague ----------
  app.post(
    '/api/equipe-cliente/convites',
    { config: gerir, schema: { body: convidarColegaSchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      const { email, clienteId } = req.body;
      const unidadeIds = [...new Set(req.body.unidadeIds)];

      const token = gerarToken();
      const jaTemConta = await req.comoUsuario(async (tx) => {
        // I must manage this customer. Anything else is "not found" (no hint that it exists).
        const [gestor] = await tx
          .select({ clienteId: usuarioCliente.clienteId })
          .from(usuarioCliente)
          .where(
            and(
              eq(usuarioCliente.usuarioId, u.id),
              eq(usuarioCliente.clienteId, clienteId),
              eq(usuarioCliente.eGestorDoCliente, true),
            ),
          );
        if (!gestor) throw new ErroHttp(404, MENSAGENS.naoEncontrado);

        // Only units released to me, of that customer. Same message for a unit that does not
        // exist, belongs to another customer, or is not released to this manager.
        const liberadas = await tx
          .select({ id: unidades.id })
          .from(unidades)
          .where(
            and(
              eq(unidades.clienteId, clienteId),
              eq(unidades.ativo, true),
              inArray(unidades.id, unidadeIds),
            ),
          );
        if (liberadas.length !== unidadeIds.length) {
          throw new ErroHttp(400, 'Escolha apenas unidades do seu cliente.', {
            campos: { unidadeIds: 'Escolha apenas unidades do seu cliente.' },
          });
        }

        const [recentes] = await tx
          .select({
            hora: sql<number>`count(*) filter (where ${convites.criadoEm} > now() - interval '1 hour')::int`,
            dia: sql<number>`count(*)::int`,
          })
          .from(convites)
          .where(
            and(
              eq(convites.criadoPorId, u.id),
              sql`${convites.criadoEm} > now() - interval '24 hours'`,
            ),
          );
        if ((recentes?.hora ?? 0) >= LIMITE_CONVITES_POR_HORA) {
          throw new ErroHttp(
            429,
            'Você enviou muitos convites na última hora. Aguarde um pouco e tente de novo.',
          );
        }
        if ((recentes?.dia ?? 0) >= LIMITE_CONVITES_POR_DIA) {
          throw new ErroHttp(
            429,
            'Você chegou ao limite de convites de hoje. Tente de novo amanhã ou fale com a loja.',
          );
        }

        // Both cases do exactly the same work from here on.
        const [existente] = await tx
          .select({ id: usuarios.id })
          .from(usuarios)
          .where(eq(usuarios.email, email));
        const [perfilCliente] = await tx.select().from(perfis).where(eq(perfis.codigo, 'cliente'));
        if (!perfilCliente) throw new Error('cliente profile missing');
        const [c] = await tx
          .insert(convites)
          .values({
            email,
            clienteId,
            perfilId: perfilCliente.id,
            criadoPorId: u.id,
            tokenHash: hashToken(token),
            expiraEm: new Date(Date.now() + config.CONVITE_HORAS * 3600_000),
            unidadeIds,
          })
          .returning();
        if (!c) throw new Error('invitation not created');
        await registrarAuditoria(tx, {
          acao: 'convite_criado',
          usuarioId: u.id,
          entidade: 'convites',
          entidadeId: c.id,
          clienteId,
          ip: req.ip,
          detalhes: { perfis_depois: ['cliente'] },
        });
        return !!existente;
      });

      // The link is only ever sent when the address has no account yet; otherwise the owner
      // gets a different message. Same handling of a delivery failure in both cases.
      try {
        await mailer.enviar(
          jaTemConta
            ? emailConviteJaTemConta(email, `${config.APP_URL}/entrar`)
            : emailConvite(email, `${config.APP_URL}/convite#token=${token}`, config.CONVITE_HORAS),
        );
      } catch (err) {
        req.log.error({ err: { tipo: (err as Error).name } }, 'colleague invitation e-mail failed');
      }
      return reply.status(202).send({ mensagem: MSG_CONVITE_COLEGA });
    },
  );

  // ---------- Deactivate a colleague (sessions are revoked at once, in the database) ----------
  app.post(
    '/api/equipe-cliente/usuarios/:id/desativar',
    { config: gerir, schema: { params: idParamSchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      if (req.params.id === u.id) {
        throw new ErroHttp(400, 'Você não pode desativar a sua própria conta.');
      }
      const ok = await req.comoUsuario(async (tx) => {
        const r = await tx.execute<{ ok: boolean }>(
          sql`select gestor_desativar_usuario(${req.params.id}::uuid, ${req.ip}::inet) as ok`,
        );
        return r.rows[0]?.ok === true;
      });
      // Unknown, other customer, store team, another manager, shared account: same 404.
      if (!ok) return naoEncontrado(req, 'usuarios', req.params.id);
      // The function above proved this person was a colleague of the manager; now tell them.
      const [pessoa] = await req.comoUsuario((tx) =>
        tx.select({ email: usuarios.email }).from(usuarios).where(eq(usuarios.id, req.params.id)),
      );
      if (pessoa) await avisarContaDesativada(req, pessoa.email);
      return reply.status(204).send();
    },
  );

  // ---------- Store admin designates the customer manager ----------
  // Only gerenciar_usuarios (admin): the narrowest existing permission, no policy change.
  // The customer cannot grant it to anyone, itself included.
  app.put(
    '/api/usuarios/:id/gestor-do-cliente',
    {
      config: exigir('gerenciar_usuarios'),
      schema: { params: idParamSchema, body: gestorDoClienteSchema },
    },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      const { clienteId, eGestor } = req.body;
      await req.comoUsuario(async (tx) => {
        const [v] = await tx
          .select({ atual: usuarioCliente.eGestorDoCliente, ativo: usuarios.ativo })
          .from(usuarioCliente)
          .innerJoin(usuarios, eq(usuarios.id, usuarioCliente.usuarioId))
          .where(
            and(
              eq(usuarioCliente.usuarioId, req.params.id),
              eq(usuarioCliente.clienteId, clienteId),
              eq(usuarios.tipo, 'cliente'),
              isNull(usuarios.maquinaId),
            ),
          );
        if (!v) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
        if (eGestor && !v.ativo) {
          throw new ErroHttp(400, 'Reative a conta antes de torná-la gestora do cliente.');
        }
        if (v.atual === eGestor) return;
        await tx
          .update(usuarioCliente)
          .set({ eGestorDoCliente: eGestor })
          .where(
            and(
              eq(usuarioCliente.usuarioId, req.params.id),
              eq(usuarioCliente.clienteId, clienteId),
            ),
          );
        const com: ['gerenciar_equipe_cliente'] = ['gerenciar_equipe_cliente'];
        await registrarAuditoria(tx, {
          acao: 'permissoes_alteradas',
          usuarioId: u.id,
          entidade: 'usuarios',
          entidadeId: req.params.id,
          clienteId,
          ip: req.ip,
          detalhes: {
            permissoes_antes: v.atual ? com : [],
            permissoes_depois: eGestor ? com : [],
          },
        });
      });
      return reply.status(204).send();
    },
  );
}
