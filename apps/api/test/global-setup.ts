import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { migrar } from '../src/db/migrar.js';
import { armazenamentoTeste } from './helpers/armazenamento.js';

// Recreates the test database schema from scratch and applies all migrations.
// `provide` exists when vitest runs it; the e2e preparation calls it with nothing.
export default async function setup({
  provide,
}: Partial<Pick<TestProject, 'provide'>> = {}): Promise<void> {
  const url = process.env.TEST_DATABASE_OWNER_URL;
  if (!url) throw new Error('TEST_DATABASE_OWNER_URL is not set');
  const cliente = new pg.Client({ connectionString: url });
  await cliente.connect();
  await cliente.query(`
    DROP SCHEMA IF EXISTS drizzle CASCADE;
    DROP SCHEMA IF EXISTS public CASCADE;
    CREATE SCHEMA public;
  `);
  await cliente.end();
  await migrar(url);
  // What the MIGRATIONS leave in ambiente_do_banco is what a real database gets: the tests read it (a database
  // made by the migrations must be a production one until somebody says otherwise).
  const padrao = new pg.Client({ connectionString: url });
  await padrao.connect();
  provide?.(
    'ambientePadraoDaMigracao',
    (await padrao.query(`SELECT valor FROM ambiente_do_banco WHERE chave = 'ambiente'`)).rows[0]
      ?.valor ?? '(sem linha)',
  );
  await padrao.end();
  // This database is a TEST one: the retention accepts short periods only here (inventario_retencao reads this).
  const marca = new pg.Client({ connectionString: url });
  await marca.connect();
  await marca.query(`UPDATE ambiente_do_banco SET valor = 'teste' WHERE chave = 'ambiente'`);
  await marca.end();
  // Attachment tests run against the S3-compatible server from docker-compose.
  await armazenamentoTeste().garantirBucket();
}
