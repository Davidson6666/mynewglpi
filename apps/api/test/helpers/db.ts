import type { Perfil, PermissaoIndividual } from '@glpi/shared';
import { eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { comoUsuario, criarDb, type Db, type Tx } from '../../src/db/cliente.js';
import { sincronizarCategorias, sincronizarExpediente } from '../../src/db/referencias.js';
import {
  chamados,
  clientes,
  maquinas,
  perfis,
  setores,
  permissoes,
  unidades,
  usuarioCarteira,
  usuarioCliente,
  usuarioClienteUnidades,
  usuarioPerfis,
  usuarioPermissoes,
  usuarios,
} from '../../src/db/schema.js';

function url(
  nome: 'TEST_DATABASE_URL' | 'TEST_DATABASE_OWNER_URL' | 'TEST_DATABASE_SISTEMA_URL',
): string {
  const v = process.env[nome];
  if (!v) throw new Error(`${nome} is not set`);
  return v;
}

/** Owner connection: fixtures only (bypasses RLS). */
export const owner = criarDb(url('TEST_DATABASE_OWNER_URL'));
/** Application connection: role glpi_app, the one the API uses. Assertions go through it. */
export const app = criarDb(url('TEST_DATABASE_URL'));
/** Scheduled-jobs connection: role glpi_sistema. */
export const sistema = criarDb(url('TEST_DATABASE_SISTEMA_URL'));

export async function encerrarConexoes(): Promise<void> {
  await Promise.all([owner.pool.end(), app.pool.end(), sistema.pool.end()]);
}

/** Removes all non-reference data between tests. */
export async function limparBanco(): Promise<void> {
  await owner.db.execute(sql`
    TRUNCATE chamado_anexos, solicitacoes_lgpd, notificacao_envios, notificacoes, sessoes_remotas, visitas, pausas,
      chamado_comentarios, chamado_eventos, chamados, inventario_snapshot, agente_atualizacoes, agente_distribuicao, agente_arquivos, agente_versoes, agentes, codigos_registro, tentativas_registro, eventos_maquina, maquina_tags, tags, maquinas, setores, contratos,
      auditoria, tentativas_login, redefinicoes_senha, sessoes_login, convites,
      usuario_cliente_unidades, usuario_cliente, usuario_carteira, usuario_permissoes,
      usuario_perfis, usuarios, unidades, clientes CASCADE
  `);
  // TRUNCATE ... CASCADE also empties politicas_sla (it references clientes): reload defaults.
  await sincronizarExpediente(owner.db);
  await sincronizarCategorias(owner.db);
}

export async function criarCliente(nome = `Cliente ${randomUUID().slice(0, 8)}`) {
  const codigoCliente = `T${randomUUID().slice(0, 8).toUpperCase()}`;
  const [c] = await owner.db
    .insert(clientes)
    .values({ razaoSocial: nome, codigoCliente })
    .returning();
  if (!c) throw new Error('cliente not created');
  const [u] = await owner.db
    .insert(unidades)
    .values({ clienteId: c.id, nome: `${nome} - Matriz` })
    .returning();
  if (!u) throw new Error('unidade not created');
  return { ...c, unidadeId: u.id };
}

export async function criarSetor(c: { id: string; unidadeId: string }, nome = 'Recepção') {
  const [s] = await owner.db
    .insert(setores)
    .values({ clienteId: c.id, unidadeId: c.unidadeId, nome })
    .returning();
  if (!s) throw new Error('setor not created');
  return s;
}

export async function criarMaquina(
  c: { id: string; unidadeId: string },
  extra: Partial<typeof maquinas.$inferInsert> = {},
) {
  const [m] = await owner.db
    .insert(maquinas)
    .values({
      clienteId: c.id,
      unidadeId: c.unidadeId,
      nome: `PC-${randomUUID().slice(0, 6)}`,
      ...extra,
    })
    .returning();
  if (!m) throw new Error('maquina not created');
  return m;
}

export interface NovoUsuario {
  perfis: Perfil[];
  tipo?: 'equipe' | 'cliente';
  clientes?: string[];
  unidades?: { clienteId: string; unidadeId: string }[];
  carteira?: string[];
  /** Customer manager of every customer in `clientes` (usuario_cliente.e_gestor_do_cliente). */
  gestorCliente?: boolean;
  individuais?: PermissaoIndividual[];
  ativo?: boolean;
  senhaHash?: string;
  email?: string;
  mfaAtivo?: boolean;
  mfaSegredo?: string | null;
}

export async function criarUsuario(n: NovoUsuario) {
  const tipo = n.tipo ?? (n.perfis.includes('cliente') ? 'cliente' : 'equipe');
  const [u] = await owner.db
    .insert(usuarios)
    .values({
      nome: 'Usuário Teste',
      email: n.email ?? `${randomUUID()}@teste.local`,
      senhaHash: n.senhaHash ?? 'not-a-real-hash',
      tipo,
      ativo: n.ativo ?? true,
      mfaAtivo: n.mfaAtivo ?? false,
      mfaSegredo: n.mfaSegredo ?? null,
    })
    .returning();
  if (!u) throw new Error('usuario not created');

  const ps = await owner.db.select().from(perfis).where(inArray(perfis.codigo, n.perfis));
  if (ps.length) {
    await owner.db
      .insert(usuarioPerfis)
      .values(ps.map((p) => ({ usuarioId: u.id, perfilId: p.id })));
  }
  for (const clienteId of n.clientes ?? []) {
    await owner.db
      .insert(usuarioCliente)
      .values({ usuarioId: u.id, clienteId, eGestorDoCliente: n.gestorCliente ?? false });
  }
  for (const v of n.unidades ?? []) {
    await owner.db.insert(usuarioClienteUnidades).values({ usuarioId: u.id, ...v });
  }
  for (const clienteId of n.carteira ?? []) {
    await owner.db.insert(usuarioCarteira).values({ usuarioId: u.id, clienteId });
  }
  for (const i of n.individuais ?? []) {
    const [p] = await owner.db.select().from(permissoes).where(eq(permissoes.codigo, i.permissao));
    if (!p) throw new Error(`unknown permission ${i.permissao}`);
    await owner.db
      .insert(usuarioPermissoes)
      .values({ usuarioId: u.id, permissaoId: p.id, concedida: i.concedida });
  }
  return u;
}

/** Runs a query as the application role, in the RLS context of `usuarioId`. */
export function comoApp<T>(usuarioId: string | null, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return comoUsuario(app.db, usuarioId, fn);
}

export type { Db };

/** Resolves to the PostgreSQL error message of a failed query (Drizzle wraps it in `cause`). */
export async function erroDoBanco(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const causa = (e as { cause?: { message?: string } }).cause;
    return causa?.message ?? (e as Error).message;
  }
  throw new Error('expected the query to fail');
}

export async function criarChamado(
  c: { id: string; unidadeId: string },
  extra: Partial<typeof chamados.$inferInsert> = {},
) {
  const [ch] = await owner.db
    .insert(chamados)
    .values({
      clienteId: c.id,
      unidadeId: c.unidadeId,
      titulo: 'Impressora não imprime',
      descricao: 'Descrição de teste',
      urgenciaDeclarada: 'media',
      prazoPrimeiroAtendimento: new Date(Date.now() + 8 * 3_600_000),
      ...extra,
    })
    .returning();
  if (!ch) throw new Error('chamado not created');
  return ch;
}
