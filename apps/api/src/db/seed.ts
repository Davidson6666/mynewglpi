// Bootstrap: creates the first admin (and sample customers in development).
//
//   pnpm db:seed -- admin@empresa.com.br "Nome do Admin"
//
// No password is created or printed: the script prints a single-use link (valid for
// RECUPERACAO_SENHA_MIN minutes) where the admin sets a password, then enrols MFA on login.
// Runs as glpi_owner because there is no user yet to authorize the action.
import { eq } from 'drizzle-orm';
import { carregarConfig } from '../config.js';
import { gerarHashSenha } from '../seguranca/senha.js';
import { gerarToken, hashToken } from '../seguranca/tokens.js';
import { criarDb } from './cliente.js';
import {
  clientes,
  perfis,
  redefinicoesSenha,
  unidades,
  usuarioPerfis,
  usuarios,
} from './schema.js';

const urlOwner = process.env.DATABASE_OWNER_URL;
if (!urlOwner) throw new Error('DATABASE_OWNER_URL is not set');
const config = carregarConfig();

// pnpm 12 forwards the literal "--" separator to the script; ignore it.
const argumentos = process.argv.slice(2).filter((a) => a !== '--');
const email = (argumentos[0] ?? '').trim().toLowerCase();
const nome = argumentos[1] ?? 'Administrador';
if (!email.includes('@')) {
  console.error('Usage: pnpm db:seed -- <admin e-mail> "<name>"');
  process.exit(1);
}

const { db, pool } = criarDb(urlOwner);
try {
  const token = gerarToken();
  await db.transaction(async (tx) => {
    const [existente] = await tx.select().from(usuarios).where(eq(usuarios.email, email));
    if (existente) throw new Error(`User ${email} already exists`);

    // Unusable random password: the admin must set one through the link.
    const senhaHash = await gerarHashSenha(gerarToken());
    const [u] = await tx
      .insert(usuarios)
      .values({ nome, email, senhaHash, tipo: 'equipe' })
      .returning();
    const [admin] = await tx.select().from(perfis).where(eq(perfis.codigo, 'admin'));
    if (!u || !admin) throw new Error('Run pnpm db:migrate first');
    await tx.insert(usuarioPerfis).values({ usuarioId: u.id, perfilId: admin.id });
    await tx.insert(redefinicoesSenha).values({
      usuarioId: u.id,
      tokenHash: hashToken(token),
      expiraEm: new Date(Date.now() + config.RECUPERACAO_SENHA_MIN * 60_000),
    });

    if (config.NODE_ENV === 'development' && (await tx.select().from(clientes)).length === 0) {
      for (const [codigoCliente, nomeCliente] of [
        ['HOSP-EX', 'Hospital Exemplo (dados fictícios)'],
        ['ADV-EX', 'Advocacia Exemplo (dados fictícios)'],
      ] as const) {
        const [c] = await tx
          .insert(clientes)
          .values({ codigoCliente, razaoSocial: nomeCliente })
          .returning();
        if (c) await tx.insert(unidades).values({ clienteId: c.id, nome: 'Matriz' });
      }
    }
  });
  console.warn(
    `Admin ${email} created. Set the password within ${config.RECUPERACAO_SENHA_MIN} minutes:`,
  );
  console.warn(`${config.APP_URL}/redefinir-senha#token=${token}`);
} finally {
  await pool.end();
}
