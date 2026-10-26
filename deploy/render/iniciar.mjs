// Render only (docs/hospedagem-render.md). Render gives the database as separate pieces (host, port, name) and generates the passwords
// as base64, which cannot go raw into a URL. This builds the three connection URLs with the passwords percent-encoded, then runs the
// command it was given (the API, the migrations, or the first admin) with them in its environment. Nothing is printed.
//   node render/iniciar.mjs node dist/server.js
import { spawn } from 'node:child_process';

const exigir = (nome) => {
  const v = process.env[nome];
  if (!v) throw new Error(`${nome} is not set`);
  return v;
};
const host = exigir('DB_HOST');
const porta = process.env.DB_PORT || '5432';
const banco = exigir('DB_NAME');
// Inside Render's private network the database speaks TLS with its own certificate, which "require" would refuse to check.
const ssl = process.env.DB_SSL === 'true' ? '?sslmode=require' : '';
const url = (papel, senha) =>
  `postgres://${papel}:${encodeURIComponent(exigir(senha))}@${host}:${porta}/${banco}${ssl}`;

const comando = process.argv.slice(2);
if (comando.length === 0) throw new Error('no command given');

const filho = spawn(comando[0], comando.slice(1), {
  stdio: 'inherit',
  env: {
    ...process.env,
    DATABASE_OWNER_URL: url('glpi_owner', 'GLPI_OWNER_PASSWORD'),
    DATABASE_URL: url('glpi_app', 'GLPI_APP_PASSWORD'),
    DATABASE_SISTEMA_URL: url('glpi_sistema', 'GLPI_SISTEMA_PASSWORD'),
  },
});
for (const sinal of ['SIGTERM', 'SIGINT']) process.on(sinal, () => filho.kill(sinal));
filho.on('exit', (codigo, sinal) => process.exit(codigo ?? (sinal ? 1 : 0)));
