// Stage 5, step 3: retention of the inventory (docs/retencao.md). Everything that removes data is the database
// function inventario_retencao(): it keeps the latest snapshot of every machine, audits each run (totals only,
// never any inventory value) and refuses a period below the minimum outside a test database. Here the team
// SEES the period and the latest runs, and an administrator may run it by hand.
import type { ExecucaoRetencao, RetencaoInventario } from '@glpi/shared';
import { RETENCAO_INVENTARIO_MINIMO_DIAS } from '@glpi/shared';
import { desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { exigir } from '../autorizacao.js';
import { auditoria } from '../db/schema.js';

export function rotasRetencaoInventario(app: FastifyInstance): void {
  const { config } = app.deps;

  // The manager sees the result (permission to see the audit); the manager does NOT run it.
  app.get(
    '/api/inventario/retencao',
    { config: exigir('ver_auditoria') },
    async (req): Promise<RetencaoInventario> => {
      const linhas = await req.comoUsuario((tx) =>
        tx
          .select({ quando: auditoria.ocorridoEm, detalhes: auditoria.detalhes })
          .from(auditoria)
          .where(eq(auditoria.acao, 'retencao_executada'))
          .orderBy(desc(auditoria.ocorridoEm))
          .limit(10),
      );
      const execucoes = linhas.flatMap((l): ExecucaoRetencao[] => {
        const d = l.detalhes as {
          total_removido?: number;
          prazo_dias?: number;
          origem?: string;
        } | null;
        if (!d || typeof d.total_removido !== 'number' || typeof d.prazo_dias !== 'number')
          return [];
        return [
          {
            quando: l.quando.toISOString(),
            totalRemovido: d.total_removido,
            prazoDias: d.prazo_dias,
            origem: d.origem === 'manual' ? 'manual' : 'agendada',
          },
        ];
      });
      return {
        prazoDias: config.INVENTARIO_RETENCAO_DIAS,
        provisorio: true,
        minimoDias: RETENCAO_INVENTARIO_MINIMO_DIAS,
        execucoes,
      };
    },
  );

  // Only an administrator (gerenciar_configuracoes): the removal cannot be undone.
  app.post(
    '/api/inventario/retencao',
    { config: exigir('gerenciar_configuracoes') },
    async (req): Promise<{ removidos: number }> => {
      const r = await req.comoUsuario((tx) =>
        tx.execute<{ removidos: number }>(
          sql`select inventario_retencao(${config.INVENTARIO_RETENCAO_DIAS}::integer, 'manual') as removidos`,
        ),
      );
      return { removidos: Number(r.rows[0]?.removidos ?? 0) };
    },
  );
}
