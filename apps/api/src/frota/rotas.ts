import { resumoDaFrota, type MaquinaDaFrota, type ResumoDaFrota } from '@glpi/shared';
import { and, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { exigir } from '../autorizacao.js';
import { agentes, clientes, maquinas } from '../db/schema.js';

// The fleet panel (docs/superpowers/specs/2026-11-28-operacao-da-frota-design.md, section 3). Read only: it reads the machines through the
// row level security of the user and hands them to the pure function of packages/shared, which does all the counting. Only admin and
// manager (ver_relatorios); nothing about tickets or people goes through here, just machine, customer, agent version and last contact.
export function rotasFrota(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/api/frota/resumo',
    { config: exigir('ver_relatorios') },
    async (req): Promise<ResumoDaFrota> => {
      const linhas = await req.comoUsuario((tx) =>
        tx
          .select({
            id: maquinas.id,
            nome: maquinas.nome,
            clienteId: maquinas.clienteId,
            clienteNome: clientes.razaoSocial,
            statusAgente: maquinas.statusAgente,
            ultimoContatoEm: maquinas.ultimoContatoEm,
            versao: agentes.versao,
          })
          .from(maquinas)
          .innerJoin(clientes, eq(clientes.id, maquinas.clienteId))
          // Only the ACTIVE agent gives the version (a revoked one is history).
          .leftJoin(agentes, and(eq(agentes.maquinaId, maquinas.id), isNull(agentes.revogadoEm)))
          .where(and(eq(maquinas.ativo, true), eq(maquinas.pendenteAprovacao, false))),
      );
      const frota: MaquinaDaFrota[] = linhas.map((l) => ({
        id: l.id,
        nome: l.nome,
        clienteId: l.clienteId,
        clienteNome: l.clienteNome,
        statusAgente: l.statusAgente,
        ultimoContatoEm: l.ultimoContatoEm ? l.ultimoContatoEm.toISOString() : null,
        versao: l.versao ?? null,
      }));
      return resumoDaFrota(frota);
    },
  );
}
