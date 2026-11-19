// The Windows tweaks of a machine (David, 2026-11-19; docs/superpowers/specs/2026-11-19-ajustes-do-windows-design.md). The list is the
// fixed catalog of the shared package; the state comes from ajustes_da_maquina, written only by the result of the agent. Team only and
// inside the portfolio (row level security): the customer portal never gets this route.
import { AJUSTES_FASE_1, idParamSchema, type AjusteDaMaquina } from '@glpi/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { naoEncontrado } from '../acesso.js';
import { exigir, usuarioObrigatorio } from '../autorizacao.js';
import { ajustesDaMaquina, maquinas } from '../db/schema.js';

const ver = exigir('ver_maquinas');

export function rotasAjustes(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/api/maquinas/:id/ajustes',
    { config: ver, schema: { params: idParamSchema } },
    async (req): Promise<AjusteDaMaquina[]> => {
      if (usuarioObrigatorio(req).tipo !== 'equipe') return naoEncontrado(req, 'maquinas', req.params.id);
      const linhas = await req.comoUsuario(async (tx) => {
        const [m] = await tx.select({ id: maquinas.id }).from(maquinas).where(eq(maquinas.id, req.params.id));
        if (!m) return null;
        return tx
          .select({ ajuste: ajustesDaMaquina.ajuste, estado: ajustesDaMaquina.estado, atualizadoEm: ajustesDaMaquina.atualizadoEm })
          .from(ajustesDaMaquina)
          .where(eq(ajustesDaMaquina.maquinaId, m.id));
      });
      if (!linhas) return naoEncontrado(req, 'maquinas', req.params.id);
      const porId = new Map(linhas.map((l) => [l.ajuste, l]));
      return AJUSTES_FASE_1.map((id) => {
        const l = porId.get(id);
        return { id, estado: l?.estado ?? 'desconhecido', atualizadoEm: l ? l.atualizadoEm.toISOString() : null };
      });
    },
  );
}
