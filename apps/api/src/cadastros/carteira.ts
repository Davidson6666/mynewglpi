import { carteiraSchema, idParamSchema, unidadesUsuarioSchema } from '@glpi/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { exigir } from '../autorizacao.js';
import {
  clientes,
  perfis,
  unidades,
  usuarioCarteira,
  usuarioCliente,
  usuarioClienteUnidades,
  usuarioPerfis,
  usuarios,
} from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';
import { auditarCadastro } from './comum.js';
import { registrarAuditoria } from '../auditoria.js';
import { usuarioObrigatorio } from '../autorizacao.js';

export function rotasCarteira(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const gerenciar = exigir('gerenciar_carteira');

  // Technicians (profiles tecnico / tecnico_amplo) with their portfolios, plus the
  // customers that can be assigned (visible to the manager through RLS).
  app.get('/api/carteira', { config: gerenciar }, async (req) =>
    req.comoUsuario(async (tx) => {
      const tecnicos = await tx
        .selectDistinct({ id: usuarios.id, nome: usuarios.nome, email: usuarios.email })
        .from(usuarios)
        .innerJoin(usuarioPerfis, eq(usuarioPerfis.usuarioId, usuarios.id))
        .innerJoin(perfis, eq(perfis.id, usuarioPerfis.perfilId))
        .where(
          and(
            eq(usuarios.ativo, true),
            eq(usuarios.tipo, 'equipe'),
            inArray(perfis.codigo, ['tecnico', 'tecnico_amplo']),
          ),
        )
        .orderBy(asc(usuarios.nome));
      const vinculos = await tx.select().from(usuarioCarteira);
      const lista = await tx
        .select({
          id: clientes.id,
          codigoCliente: clientes.codigoCliente,
          nome: clientes.razaoSocial,
        })
        .from(clientes)
        .where(eq(clientes.ativo, true))
        .orderBy(asc(clientes.razaoSocial));
      return {
        tecnicos: tecnicos.map((t) => ({
          ...t,
          clienteIds: vinculos.filter((v) => v.usuarioId === t.id).map((v) => v.clienteId),
        })),
        clientes: lista,
      };
    }),
  );

  app.put(
    '/api/carteira/:id',
    { config: gerenciar, schema: { params: idParamSchema, body: carteiraSchema } },
    async (req, reply) => {
      const novos = [...new Set(req.body.clienteIds)];
      await req.comoUsuario(async (tx) => {
        const [alvo] = await tx
          .select()
          .from(usuarios)
          .where(and(eq(usuarios.id, req.params.id), eq(usuarios.tipo, 'equipe')));
        if (!alvo) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
        if (novos.length) {
          const visiveis = await tx
            .select({ id: clientes.id })
            .from(clientes)
            .where(inArray(clientes.id, novos));
          if (visiveis.length !== novos.length) throw new ErroHttp(404, 'Cliente não encontrado.');
        }
        const codigos = async (ids: string[]) =>
          ids.length
            ? (
                await tx
                  .select({ c: clientes.codigoCliente })
                  .from(clientes)
                  .where(inArray(clientes.id, ids))
              )
                .map((x) => x.c)
                .sort()
            : [];
        const antes = (
          await tx.select().from(usuarioCarteira).where(eq(usuarioCarteira.usuarioId, alvo.id))
        ).map((v) => v.clienteId);
        // Removing a technician from a portfolio deletes only the link, never history.
        await tx.delete(usuarioCarteira).where(eq(usuarioCarteira.usuarioId, alvo.id));
        if (novos.length) {
          await tx
            .insert(usuarioCarteira)
            .values(novos.map((clienteId) => ({ usuarioId: alvo.id, clienteId })));
        }
        await registrarAuditoria(tx, {
          acao: 'carteira_alterada',
          usuarioId: usuarioObrigatorio(req).id,
          entidade: 'usuarios',
          entidadeId: alvo.id,
          ip: req.ip,
          detalhes: {
            alteracoes: [
              { campo: 'clientes', antes: await codigos(antes), depois: await codigos(novos) },
            ],
          },
        });
      });
      return reply.status(204).send();
    },
  );

  // Units a customer user may see. Done by the team, never by the customer.
  app.put(
    '/api/usuarios-cliente/:id/unidades',
    { config: gerenciar, schema: { params: idParamSchema, body: unidadesUsuarioSchema } },
    async (req, reply) => {
      const { clienteId } = req.body;
      const novas = [...new Set(req.body.unidadeIds)];
      await req.comoUsuario(async (tx) => {
        const [vinculo] = await tx
          .select()
          .from(usuarioCliente)
          .where(
            and(
              eq(usuarioCliente.usuarioId, req.params.id),
              eq(usuarioCliente.clienteId, clienteId),
            ),
          );
        if (!vinculo) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
        const nomes = async (ids: string[]) =>
          ids.length
            ? (
                await tx
                  .select({ id: unidades.id, nome: unidades.nome })
                  .from(unidades)
                  .where(and(inArray(unidades.id, ids), eq(unidades.clienteId, clienteId)))
              )
                .map((u) => u.nome)
                .sort()
            : [];
        const depois = await nomes(novas);
        if (depois.length !== novas.length) {
          throw new ErroHttp(400, 'Uma das unidades não pertence a este cliente.');
        }
        const antes = (
          await tx
            .select()
            .from(usuarioClienteUnidades)
            .where(
              and(
                eq(usuarioClienteUnidades.usuarioId, req.params.id),
                eq(usuarioClienteUnidades.clienteId, clienteId),
              ),
            )
        ).map((v) => v.unidadeId);
        await tx
          .delete(usuarioClienteUnidades)
          .where(
            and(
              eq(usuarioClienteUnidades.usuarioId, req.params.id),
              eq(usuarioClienteUnidades.clienteId, clienteId),
            ),
          );
        if (novas.length) {
          await tx
            .insert(usuarioClienteUnidades)
            .values(novas.map((unidadeId) => ({ usuarioId: req.params.id, clienteId, unidadeId })));
        }
        await auditarCadastro(tx, req, {
          acao: 'unidades_usuario_alteradas',
          entidade: 'usuarios',
          entidadeId: req.params.id,
          clienteId,
          antes: { unidades: await nomes(antes) },
          depois: { unidades: depois },
          mapa: { unidades: 'unidades' },
        });
      });
      return reply.status(204).send();
    },
  );
}
