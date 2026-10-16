import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import * as schema from './schema.js';

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export function criarDb(url: string): { db: Db; pool: pg.Pool } {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  return { db: drizzle(pool, { schema }), pool };
}

/**
 * Runs `fn` in a transaction scoped to a user. RLS policies read `app.usuario_id`;
 * `set_config(..., true)` makes it local to this transaction, so it never leaks to
 * another request through the pool. Pass null for anonymous work (login, invitations).
 */
export function comoUsuario<T>(
  db: Db,
  usuarioId: string | null,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.usuario_id', ${usuarioId ?? ''}, true)`);
    return fn(tx);
  });
}
