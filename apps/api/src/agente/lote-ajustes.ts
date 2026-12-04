import { sql } from 'drizzle-orm';
import type { Db } from '../db/cliente.js';

// The queue of the batches of Windows tweaks (docs/superpowers/specs/2026-12-04-lote-de-ajustes-design.md): once a minute, inside the
// scheduled jobs, the database function asks the next tweak of each machine of a running batch. All the rules live in the function; this
// only calls it. A failure here is reported by a fixed text and never stops another job (the rows are retried on the next minute).

export async function avancarLotes(d: { db: Db }): Promise<number> {
  try {
    const r = await d.db.execute<{ n: number }>(sql`select lote_ajustes_avancar() as n`);
    return r.rows[0]?.n ?? 0;
  } catch {
    // Only a fixed text: the message of the driver may carry the connection string.
    console.error('lote_ajustes_avancar_falhou');
    return 0;
  }
}
