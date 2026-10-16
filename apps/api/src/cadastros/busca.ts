import { buscaSchema, numeroExibido } from '@glpi/shared';
import { and, asc, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { autenticado, usuarioObrigatorio } from '../autorizacao.js';
import { chamados, clientes, maquinas, setores, unidades } from '../db/schema.js';
import { contem } from './comum.js';

const LIMITE_POR_GRUPO = 10;

/**
 * Global search (top bar). Runs under RLS, so it never returns a record the user cannot
 * see. Only active records. A machine found through its AnyDesk ID is flagged as
 * sensitive and the ID itself is never returned; AnyDesk search is team-only.
 */
export function rotasBusca(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/api/busca',
    { config: autenticado, schema: { querystring: buscaSchema } },
    async (req) => {
      const u = usuarioObrigatorio(req);
      const equipe = u.tipo === 'equipe';
      const podeVerMaquinas = u.permissoes.includes('ver_maquinas');
      const q = req.query.q;
      const padrao = contem(q);
      // AnyDesk IDs are stored without spaces; "123 456 789" should still match.
      const padraoAnydesk = contem(q.replace(/\s/g, '').toLowerCase());

      return req.comoUsuario(async (tx) => {
        const grupoClientes = equipe
          ? await tx
              .select({
                id: clientes.id,
                codigoCliente: clientes.codigoCliente,
                nome: clientes.razaoSocial,
              })
              .from(clientes)
              .where(
                and(
                  eq(clientes.ativo, true),
                  or(
                    ilike(clientes.razaoSocial, padrao),
                    ilike(clientes.nomeFantasia, padrao),
                    ilike(clientes.codigoCliente, padrao),
                  ),
                ),
              )
              .orderBy(asc(clientes.razaoSocial))
              .limit(LIMITE_POR_GRUPO)
          : [];

        // Tickets by number ("HOSP-EX-12" or "12") or title. Team only; RLS applies.
        const numero = /^(?:(.+)-)?(\d{1,9})$/.exec(q.trim());
        const porNumero = numero
          ? and(
              eq(chamados.numero, Number(numero[2])),
              numero[1] ? eq(clientes.codigoCliente, numero[1].toUpperCase()) : undefined,
            )
          : undefined;
        const grupoChamados =
          equipe && u.permissoes.includes('ver_chamados')
            ? (
                await tx
                  .select({
                    id: chamados.id,
                    numero: chamados.numero,
                    codigoCliente: clientes.codigoCliente,
                    titulo: chamados.titulo,
                    status: chamados.status,
                    cliente: clientes.razaoSocial,
                  })
                  .from(chamados)
                  .innerJoin(clientes, eq(clientes.id, chamados.clienteId))
                  .where(or(ilike(chamados.titulo, padrao), porNumero))
                  .orderBy(desc(chamados.abertoEm))
                  .limit(LIMITE_POR_GRUPO)
              ).map((c) => ({ ...c, numeroExibido: numeroExibido(c.codigoCliente, c.numero) }))
            : [];

        if (!podeVerMaquinas)
          return { clientes: grupoClientes, chamados: grupoChamados, maquinas: [] };

        const campos: [string, SQL][] = [
          ['nome', sql`${maquinas.nome} ilike ${padrao}`],
          ['ip', sql`${maquinas.ipInterno} ilike ${padrao}`],
          ['usuario', sql`${maquinas.usuarioAtual} ilike ${padrao}`],
          ['serial', sql`${maquinas.serial} ilike ${padrao}`],
          ['patrimonio', sql`${maquinas.patrimonio} ilike ${padrao}`],
          ['cliente', sql`${clientes.razaoSocial} ilike ${padrao}`],
        ];
        const porAnydesk = equipe ? sql`${maquinas.anydeskId} ilike ${padraoAnydesk}` : sql`false`;
        const qualquer = or(...campos.map(([, c]) => c), porAnydesk);

        const linhas = await tx
          .select({
            id: maquinas.id,
            nome: maquinas.nome,
            cliente: clientes.razaoSocial,
            unidade: unidades.nome,
            setor: setores.nome,
            usuarioAtual: maquinas.usuarioAtual,
            ipInterno: maquinas.ipInterno,
            serial: maquinas.serial,
            patrimonio: maquinas.patrimonio,
            sensivel: sql<boolean>`coalesce(${porAnydesk}, false)`,
            ...Object.fromEntries(
              campos.map(([n, c]) => [`m_${n}`, sql<boolean>`coalesce(${c}, false)`]),
            ),
          })
          .from(maquinas)
          .innerJoin(clientes, eq(clientes.id, maquinas.clienteId))
          .innerJoin(unidades, eq(unidades.id, maquinas.unidadeId))
          .leftJoin(setores, eq(setores.id, maquinas.setorId))
          .where(and(eq(maquinas.ativo, true), eq(clientes.ativo, true), qualquer))
          .orderBy(asc(maquinas.nome))
          .limit(LIMITE_POR_GRUPO);

        const maquinasEncontradas = linhas.map((l) => {
          const r = l as typeof l & Record<string, boolean>;
          const campo = campos.map(([n]) => n).find((n) => r[`m_${n}`]) ?? null;
          return {
            id: l.id,
            nome: l.nome,
            cliente: l.cliente,
            unidade: l.unidade,
            setor: l.setor,
            usuarioAtual: l.usuarioAtual,
            // Which field matched, for display. Never the AnyDesk ID.
            correspondencia: campo,
            ipInterno: campo === 'ip' ? l.ipInterno : null,
            serial: campo === 'serial' ? l.serial : null,
            patrimonio: campo === 'patrimonio' ? l.patrimonio : null,
            sensivel: l.sensivel,
          };
        });
        return { clientes: grupoClientes, chamados: grupoChamados, maquinas: maquinasEncontradas };
      });
    },
  );
}
