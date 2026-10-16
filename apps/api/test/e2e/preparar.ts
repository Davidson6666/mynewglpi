// Prepares the test database for the browser (Playwright) tests in apps/web/e2e:
// recreates the schema, then creates one user per profile with a known password and,
// for team users, an enrolled TOTP secret. Writes the credentials to the JSON path in argv.
import { writeFileSync } from 'node:fs';
import { PERFIS } from '@glpi/shared';
import setup from '../global-setup.js';
import { SENHA, criarUsuarioComSenha } from '../helpers/app.js';
import { criarCliente, encerrarConexoes } from '../helpers/db.js';

const destino = process.argv[2];
if (!destino) throw new Error('Usage: preparar.ts <output.json>');

await setup();
const cliente = await criarCliente('Hospital Exemplo (fictício)');
await criarCliente('Advocacia Exemplo (fictícia)');

const usuarios: Record<string, { email: string; segredo: string | null }> = {};
for (const perfil of PERFIS) {
  const u = await criarUsuarioComSenha({
    perfis: [perfil],
    email: `${perfil}@e2e.local`,
    clientes: perfil === 'cliente' ? [cliente.id] : [],
  });
  usuarios[perfil] = { email: u.email, segredo: u.segredo };
}
writeFileSync(destino, JSON.stringify({ senha: SENHA, usuarios }, null, 2));
await encerrarConexoes();
