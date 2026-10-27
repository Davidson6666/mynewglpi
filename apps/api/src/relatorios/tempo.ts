import { minutosDeResolucao, type Calendario } from '@glpi/shared';
import { sql } from 'drizzle-orm';
import type { Tx } from '../db/cliente.js';

export interface ChamadoResolvido {
  id: string;
  abertoEm: Date;
  resolvidoEm: Date;
}

/**
 * Resolution time of each ticket in BUSINESS minutes, with the time spent paused left out (docs/etapa-6.md). The pauses of all the
 * tickets come in one query. Reopened tickets count from the opening, as the report asks for what the customer lived.
 */
export async function minutosDeResolucaoPorChamado(
  tx: Tx,
  chamados: readonly ChamadoResolvido[],
  cal: Calendario,
): Promise<Map<string, number>> {
  const resultado = new Map<string, number>();
  if (chamados.length === 0) return resultado;
  const ids = chamados.map((c) => c.id);
  const ps = await tx.execute<{ chamado_id: string; inicio: Date; fim: Date | null }>(sql`
    select p.chamado_id, p.inicio, p.fim from pausas p
    where p.chamado_id in (${sql.join(
      ids.map((i) => sql`${i}::uuid`),
      sql`, `,
    )})`);
  const porChamado = new Map<string, { inicio: Date; fim: Date | null }[]>();
  for (const p of ps.rows) {
    const lista = porChamado.get(p.chamado_id) ?? [];
    lista.push({ inicio: new Date(p.inicio), fim: p.fim ? new Date(p.fim) : null });
    porChamado.set(p.chamado_id, lista);
  }
  for (const c of chamados) {
    resultado.set(
      c.id,
      minutosDeResolucao(
        new Date(c.abertoEm),
        new Date(c.resolvidoEm),
        porChamado.get(c.id) ?? [],
        cal,
      ),
    );
  }
  return resultado;
}

export function media(valores: readonly number[]): number | null {
  return valores.length ? Math.round(valores.reduce((a, b) => a + b, 0) / valores.length) : null;
}
