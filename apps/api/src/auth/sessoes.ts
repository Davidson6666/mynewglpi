import {
  visaoInicial,
  visoesDisponiveis,
  type Perfil,
  type Permissao,
  type SessaoUsuario,
  type TipoUsuario,
} from '@glpi/shared';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Config } from '../config.js';
import { comoUsuario, type Db, type Tx } from '../db/cliente.js';
import { clientes, perfis, sessoesLogin, usuarioPerfis, usuarios } from '../db/schema.js';
import { gerarToken, hashToken } from '../seguranca/tokens.js';

export interface UsuarioAtual {
  id: string;
  nome: string;
  email: string;
  tipo: TipoUsuario;
  perfis: Perfil[];
  permissoes: Permissao[];
  sessaoId: string;
  /** Set when the session is the one of a COMPUTER (see docs/acesso-pelo-pc.md). */
  maquina: { id: string; nome: string } | null;
}

const MINUTO = 60_000;
// Avoids a write on every request; inactivity precision of one minute is enough.
const INTERVALO_TOQUE_MS = MINUTO;

export function limitesSessao(config: Config, tipo: TipoUsuario, ehPc = false) {
  if (ehPc) {
    return {
      inatividadeMs: config.SESSAO_PC_INATIVIDADE_MIN * MINUTO,
      absolutaMs: config.SESSAO_PC_ABSOLUTA_MIN * MINUTO,
    };
  }
  return tipo === 'equipe'
    ? {
        inatividadeMs: config.SESSAO_EQUIPE_INATIVIDADE_MIN * MINUTO,
        absolutaMs: config.SESSAO_EQUIPE_ABSOLUTA_MIN * MINUTO,
      }
    : {
        inatividadeMs: config.SESSAO_CLIENTE_INATIVIDADE_MIN * MINUTO,
        absolutaMs: config.SESSAO_CLIENTE_ABSOLUTA_MIN * MINUTO,
      };
}

export async function criarSessao(
  tx: Tx,
  config: Config,
  u: { id: string; tipo: TipoUsuario; maquina?: { id: string } | null },
  dispositivoHash: string,
  ip: string,
): Promise<{ token: string; expiraEm: Date }> {
  const token = gerarToken();
  const expiraEm = new Date(
    Date.now() + limitesSessao(config, u.tipo, Boolean(u.maquina)).absolutaMs,
  );
  await tx.insert(sessoesLogin).values({
    usuarioId: u.id,
    tokenHash: hashToken(token),
    dispositivo: dispositivoHash,
    ip,
    expiraEm,
  });
  return { token, expiraEm };
}

/**
 * Resolves a session token to the current user. Returns null when the session is unknown,
 * revoked, past its absolute expiry, idle for too long, or the user is inactive.
 * Checking `usuarios.ativo` here is what makes deactivation take effect immediately.
 */
export async function validarSessao(
  db: Db,
  config: Config,
  token: string,
): Promise<UsuarioAtual | null> {
  const [s] = await db
    .select({
      sessaoId: sessoesLogin.id,
      ultimaAtividadeEm: sessoesLogin.ultimaAtividadeEm,
      usuarioId: usuarios.id,
      tipo: usuarios.tipo,
      maquinaId: usuarios.maquinaId,
    })
    .from(sessoesLogin)
    .innerJoin(usuarios, eq(usuarios.id, sessoesLogin.usuarioId))
    .where(
      and(
        eq(sessoesLogin.tokenHash, hashToken(token)),
        isNull(sessoesLogin.revogadaEm),
        gt(sessoesLogin.expiraEm, sql`now()`),
        eq(usuarios.ativo, true),
      ),
    );
  if (!s) return null;

  const agora = Date.now();
  if (
    agora - s.ultimaAtividadeEm.getTime() >
    limitesSessao(config, s.tipo, s.maquinaId !== null).inatividadeMs
  ) {
    return null;
  }
  if (agora - s.ultimaAtividadeEm.getTime() > INTERVALO_TOQUE_MS) {
    await db
      .update(sessoesLogin)
      .set({ ultimaAtividadeEm: new Date(agora) })
      .where(eq(sessoesLogin.id, s.sessaoId));
  }

  const u = await carregarUsuario(db, s.usuarioId);
  return u ? { ...u, sessaoId: s.sessaoId } : null;
}

/** Loads identity and effective permissions. Permissions come from app_permissoes(), the same source RLS uses. */
export async function carregarUsuario(
  db: Db,
  usuarioId: string,
): Promise<Omit<UsuarioAtual, 'sessaoId'> | null> {
  return comoUsuario(db, usuarioId, async (tx) => {
    const [u] = await tx
      .select({
        id: usuarios.id,
        nome: usuarios.nome,
        email: usuarios.email,
        tipo: usuarios.tipo,
        maquinaId: usuarios.maquinaId,
      })
      .from(usuarios)
      .where(and(eq(usuarios.id, usuarioId), eq(usuarios.ativo, true)));
    if (!u) return null;
    const ps = await tx
      .select({ codigo: perfis.codigo })
      .from(usuarioPerfis)
      .innerJoin(perfis, eq(perfis.id, usuarioPerfis.perfilId))
      .where(eq(usuarioPerfis.usuarioId, usuarioId));
    const r = await tx.execute<{ p: string[] }>(sql`select app_permissoes() as p`);
    const { maquinaId, ...pessoa } = u;
    return {
      ...pessoa,
      maquina: maquinaId ? { id: maquinaId, nome: u.nome } : null,
      perfis: ps.map((p) => p.codigo as Perfil),
      permissoes: (r.rows[0]?.p ?? []) as Permissao[],
    };
  });
}

export async function revogarSessoesDoUsuario(tx: Tx, usuarioId: string): Promise<void> {
  await tx
    .update(sessoesLogin)
    .set({ revogadaEm: new Date() })
    .where(and(eq(sessoesLogin.usuarioId, usuarioId), isNull(sessoesLogin.revogadaEm)));
}

export async function montarSessaoUsuario(
  db: Db,
  u: Omit<UsuarioAtual, 'sessaoId'>,
): Promise<SessaoUsuario> {
  // RLS limits this to customers the user may see.
  const visiveis = await comoUsuario(db, u.id, (tx) =>
    u.tipo === 'cliente'
      ? tx.select({ id: clientes.id, nome: clientes.razaoSocial }).from(clientes)
      : Promise.resolve([]),
  );
  return {
    id: u.id,
    nome: u.nome,
    email: u.email,
    tipo: u.tipo,
    perfis: u.perfis,
    permissoes: u.permissoes,
    visoes: visoesDisponiveis(u.tipo, u.permissoes),
    visaoInicial: visaoInicial(u.tipo, u.permissoes),
    clientes: visiveis,
    maquina: u.maquina,
  };
}
