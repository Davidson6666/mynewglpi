import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { criarDb } from './cliente.js';
import { sincronizarReferencias } from './referencias.js';

export const PASTA_MIGRACOES = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** Applies migrations and the reference seed. Must run with the owner role, never glpi_app. */
export async function migrar(urlOwner: string): Promise<void> {
  const { db, pool } = criarDb(urlOwner);
  try {
    await migrate(db, { migrationsFolder: PASTA_MIGRACOES });
    await sincronizarReferencias(db);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_OWNER_URL;
  if (!url) throw new Error('DATABASE_OWNER_URL is not set');
  await migrar(url);
  console.warn('Migrations applied.');
}
