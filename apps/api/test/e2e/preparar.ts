// Prepares the test database for the browser (Playwright) tests in apps/web/e2e:
// recreates the schema, then creates one user per profile with a known password and,
// for team users, an enrolled TOTP secret. Writes the credentials to the JSON path in argv.
import { writeFileSync } from 'node:fs';
import { PERFIS } from '@glpi/shared';
import { eq } from 'drizzle-orm';
import { clientes } from '../../src/db/schema.js';
import setup from '../global-setup.js';
import { SENHA, criarUsuarioComSenha } from '../helpers/app.js';
import { criarCliente, criarMaquina, criarSetor, encerrarConexoes, owner } from '../helpers/db.js';

const destino = process.argv[2];
if (!destino) throw new Error('Usage: preparar.ts <output.json>');

await setup();
const cliente = await criarCliente('Hospital Exemplo (fictício)');
await owner.db
  .update(clientes)
  .set({ codigoCliente: 'HOSP-EX' })
  .where(eq(clientes.id, cliente.id));
const outro = await criarCliente('Advocacia Exemplo (fictícia)');
await owner.db.update(clientes).set({ codigoCliente: 'ADV-EX' }).where(eq(clientes.id, outro.id));
const setor = await criarSetor(cliente, 'Recepção');
const maquina = await criarMaquina(cliente, {
  nome: 'RECEPCAO-01',
  setorId: setor.id,
  usuarioAtual: 'maria.recepcao',
  anydeskId: '123456789',
  sistemaOperacional: 'Windows 11 Pro',
  ipInterno: '192.168.10.21',
  patrimonio: 'PAT-0001',
  serial: 'SN-ABC-001',
  garantiaAte: '2030-12-31',
});
await criarMaquina(outro, { nome: 'ADVOCACIA-01', usuarioAtual: 'maria.advocacia' });

const usuarios: Record<string, { email: string; segredo: string | null }> = {};
for (const perfil of PERFIS) {
  const u = await criarUsuarioComSenha({
    perfis: [perfil],
    email: `${perfil}@e2e.local`,
    clientes: perfil === 'cliente' ? [cliente.id] : [],
    unidades: perfil === 'cliente' ? [{ clienteId: cliente.id, unidadeId: cliente.unidadeId }] : [],
    // The technician has only the hospital in the portfolio.
    carteira: perfil === 'tecnico' ? [cliente.id] : [],
  });
  usuarios[perfil] = { email: u.email, segredo: u.segredo };
}
writeFileSync(
  destino,
  JSON.stringify({ senha: SENHA, usuarios, clienteId: cliente.id, maquinaId: maquina.id }, null, 2),
);
await encerrarConexoes();
