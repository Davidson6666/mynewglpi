import pg from 'pg';
import { migrar } from '../src/db/migrar.js';
import { armazenamentoTeste } from './helpers/armazenamento.js';

// Recreates the test database schema from scratch and applies all migrations.
export default async function setup(): Promise<void> {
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
  // Attachment tests run against the S3-compatible server from docker-compose.
  await armazenamentoTeste().garantirBucket();
}
