// Retention of the msinfo32 files (docs/retencao.md; 90 days, PROVISIONAL). Runs with the system role (glpi_sistema): the database
// lists what expired (nfo_vencidos) and removes the rows (nfo_apagar_vencidos, which only removes expired rows whatever ids it is
// given); here the OBJECT is removed from the store first. A row is removed only after its object was, so a failure of the store
// leaves the row for the next round and never leaves a file nobody can find.
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../db/cliente.js';

export async function limparNfoVencidos(
  db: Db | Tx,
  apagarObjeto: (chave: string) => Promise<void>,
): Promise<number> {
  const vencidos = await db.execute<{ o_id: string; o_chave: string }>(
    sql`select * from nfo_vencidos()`,
  );
  const apagados: string[] = [];
  for (const v of vencidos.rows) {
    try {
      await apagarObjeto(v.o_chave);
      apagados.push(v.o_id);
    } catch {
      // The store did not answer: the row stays and the next round tries again.
    }
  }
  if (apagados.length === 0) return 0;
  const ids = sql.join(
    apagados.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const r = await db.execute<{ n: number }>(sql`select nfo_apagar_vencidos(array[${ids}]) as n`);
  return Number(r.rows[0]?.n ?? 0);
}
