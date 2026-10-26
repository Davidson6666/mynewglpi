// Render only (docs/hospedagem-render.md). Runs in the pre-deploy, after the migrations: proves that the two runtime roles can really see the
// tables, and prints what it found. If the application role cannot read the system, the deploy FAILS here (the old version stays live)
// instead of a broken version going live. Read-only: it changes nothing. Needs the three DATABASE_*_URL that iniciar.mjs builds.
import pg from 'pg';

const conectar = async (nome) => {
  const url = process.env[nome];
  if (!url) throw new Error(`${nome} is not set`);
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  return c;
};
const linha = (titulo, valor) => console.warn(`verify: ${titulo} => ${JSON.stringify(valor)}`);

const dono = await conectar('DATABASE_OWNER_URL');
try {
  const q = async (sql) => (await dono.query(sql)).rows;
  linha(
    'database / user / search_path',
    await q(
      'SELECT current_database() AS banco, current_user AS usuario, current_schemas(true) AS caminho',
    ),
  );
  linha(
    'where tentativas_login lives',
    await q("SELECT schemaname, tableowner FROM pg_tables WHERE tablename = 'tentativas_login'"),
  );
  linha(
    'tables per schema',
    await q(
      "SELECT schemaname, count(*)::int AS n FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema') GROUP BY 1",
    ),
  );
  linha(
    'schema usage (app, sistema)',
    await q(
      "SELECT has_schema_privilege('glpi_app', 'public', 'USAGE') AS app, has_schema_privilege('glpi_sistema', 'public', 'USAGE') AS sistema",
    ),
  );
  linha(
    'schema public (owner, acl)',
    await q(
      "SELECT nspowner::regrole::text AS dono, nspacl::text AS acl FROM pg_namespace WHERE nspname = 'public'",
    ),
  );
  linha(
    'migrations applied',
    await q('SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations'),
  );
  linha(
    'roles',
    await q(
      "SELECT rolname, rolbypassrls, rolsuper FROM pg_roles WHERE rolname IN ('glpi_owner', 'glpi_app', 'glpi_sistema') ORDER BY 1",
    ),
  );
} finally {
  await dono.end();
}

// The checks that decide: each role reads a table it is meant to read (RLS may return no row; what matters is that the query works).
const provas = [
  ['DATABASE_URL', 'glpi_app', 'SELECT count(*) FROM tentativas_login'],
  ['DATABASE_URL', 'glpi_app', 'SELECT count(*) FROM usuarios'],
  ['DATABASE_SISTEMA_URL', 'glpi_sistema', 'SELECT count(*) FROM chamados'],
  ['DATABASE_SISTEMA_URL', 'glpi_sistema', 'SELECT count(*) FROM notificacoes'],
];
let falhou = false;
for (const [variavel, papel, sql] of provas) {
  const c = await conectar(variavel);
  try {
    await c.query(sql);
    console.warn(`verify: OK    ${papel}: ${sql}`);
  } catch (e) {
    falhou = true;
    console.warn(`verify: FAIL  ${papel}: ${sql} -> ${e.message}`);
  } finally {
    await c.end();
  }
}
if (falhou) {
  console.warn('verify: a runtime role cannot read the tables: stopping this deploy');
  process.exit(1);
}
console.warn('verify: all checks passed');
