// Render only (docs/hospedagem-render.md). A managed PostgreSQL gives ONE administrator user and no superuser, so the three roles of the
// system are created here, on every deploy, before the migrations. Safe to repeat: existing roles only get their password set again.
//   glpi_owner   owns the schema, runs the migrations. Never used by the running API.
//   glpi_app     used by the API. Not superuser, no BYPASSRLS, not table owner: Row Level Security always applies to it.
//   glpi_sistema scheduled jobs. NO BYPASSRLS (a managed database cannot give it): it reads through the policies of migration 0029.
// Needs: DB_ADMIN_URL (the administrator of the managed database) and the three passwords. Nothing is printed except what was done.
import pg from 'pg';

const admin = process.env.DB_ADMIN_URL;
const senhas = {
  glpi_owner: process.env.GLPI_OWNER_PASSWORD,
  glpi_app: process.env.GLPI_APP_PASSWORD,
  glpi_sistema: process.env.GLPI_SISTEMA_PASSWORD,
};
if (!admin) throw new Error('DB_ADMIN_URL is not set');
for (const [papel, senha] of Object.entries(senhas)) {
  if (!senha || senha.length < 24)
    throw new Error(`${papel}: the password is missing or shorter than 24 characters`);
}

const cliente = new pg.Client({ connectionString: admin });
await cliente.connect();
try {
  const banco = (await cliente.query('SELECT current_database() AS nome')).rows[0].nome;
  const existentes = new Set(
    (
      await cliente.query(
        "SELECT rolname FROM pg_roles WHERE rolname IN ('glpi_owner', 'glpi_app', 'glpi_sistema')",
      )
    ).rows.map((r) => r.rolname),
  );
  for (const [papel, senha] of Object.entries(senhas)) {
    // Role names are fixed above; the password is a quoted SQL literal (standard_conforming_strings is on).
    // The attributes are given at creation only: a role that is not a superuser may not even mention SUPERUSER or BYPASSRLS later.
    const verbo = existentes.has(papel) ? 'ALTER' : 'CREATE';
    const atributos =
      verbo === 'CREATE' ? 'LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS' : '';
    await cliente.query(`${verbo} ROLE ${papel} ${atributos} PASSWORD ${literal(senha)}`);
    console.warn(`${verbo === 'CREATE' ? 'created' : 'updated'} role ${papel}`);
  }
  // The administrator of the managed database must be able to hand objects to glpi_owner.
  await cliente.query('GRANT glpi_owner TO CURRENT_USER');
  await cliente.query(`ALTER DATABASE "${banco}" OWNER TO glpi_owner`);
  await cliente.query(`REVOKE ALL ON DATABASE "${banco}" FROM PUBLIC`);
  await cliente.query(`GRANT CONNECT ON DATABASE "${banco}" TO glpi_owner, glpi_app, glpi_sistema`);
  await cliente.query('ALTER SCHEMA public OWNER TO glpi_owner');
  await cliente.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
  console.warn('database ownership and connect rights set');
} finally {
  await cliente.end();
}

/** Standard SQL string literal. */
function literal(valor) {
  return `'${String(valor).replaceAll("'", "''")}'`;
}
