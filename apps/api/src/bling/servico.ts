// The Bling connection in use (David, 2026-11-07). The tokens live encrypted in one row that only database functions reach. A renewal is
// made and SAVED in its own transaction, before the look-up that needs it: Bling rotates the refresh token, so losing the new one because
// the look-up failed afterwards would leave the connection dead. The row is locked during a renewal so two requests never renew at once.
import { sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { ErroHttp } from '../erros.js';
import { cifrar, decifrar } from '../seguranca/tokens.js';
import { ErroDoBling, type ClienteBling, type TokensDoBling } from './cliente.js';

const MSG_NAO_CONECTADO = 'O Bling ainda não foi conectado. Peça ao administrador para conectar.';
const MSG_EXPIROU =
  'A conexão com o Bling expirou. Peça ao administrador para conectar de novo, em Configurações.';
const MSG_FORA_DO_AR = 'O Bling não respondeu. Tente de novo em instantes.';
const FOLGA_MS = 60_000;

type Linha = {
  access_cifrado: string;
  refresh_cifrado: string;
  expira_em: Date;
  conectado_em: Date;
};

export async function guardarTokens(
  req: FastifyRequest,
  t: TokensDoBling,
  chave: string,
  nova: boolean,
): Promise<void> {
  await req.comoUsuario(async (tx) => {
    await tx.execute(
      sql`select bling_conexao_gravar(${cifrar(t.access, chave)}, ${cifrar(t.refresh, chave)}, ${t.expiraEm.toISOString()}::timestamptz, ${nova})`,
    );
  });
}

/** The state of the connection for the screen. */
export async function estadoDaConexao(
  req: FastifyRequest,
): Promise<{ conectadoEm: string | null }> {
  const linha = await req.comoUsuario(async (tx) => {
    const r = await tx.execute<Linha>(sql`select * from bling_conexao_ler(false)`);
    return r.rows[0] ?? null;
  });
  return { conectadoEm: linha ? new Date(linha.conectado_em).toISOString() : null };
}

/**
 * A valid access token. It renews first when the stored one is about to expire, or when `recusado` names the one Bling just refused
 * (unless someone already renewed in the meantime: then the stored one is simply used).
 */
async function acesso(
  req: FastifyRequest,
  bling: ClienteBling,
  chave: string,
  recusado?: string,
): Promise<string> {
  return req.comoUsuario(async (tx) => {
    const r = await tx.execute<Linha>(sql`select * from bling_conexao_ler(true)`);
    const linha = r.rows[0];
    if (!linha) throw new ErroHttp(409, MSG_NAO_CONECTADO);
    let atual: string;
    let renovacao: string;
    try {
      atual = decifrar(linha.access_cifrado, chave);
      renovacao = decifrar(linha.refresh_cifrado, chave);
    } catch {
      throw new ErroHttp(409, MSG_EXPIROU);
    }
    const vencendo = new Date(linha.expira_em).getTime() - Date.now() < FOLGA_MS;
    if (!vencendo && atual !== recusado) return atual;
    let novos: TokensDoBling;
    try {
      novos = await bling.renovar(renovacao);
    } catch (e) {
      if (e instanceof ErroDoBling && e.tipo === 'recusado') throw new ErroHttp(409, MSG_EXPIROU);
      throw new ErroHttp(502, MSG_FORA_DO_AR);
    }
    await tx.execute(
      sql`select bling_conexao_gravar(${cifrar(novos.access, chave)}, ${cifrar(novos.refresh, chave)}, ${novos.expiraEm.toISOString()}::timestamptz, false)`,
    );
    return novos.access;
  });
}

/** Runs `usar` with a valid access token; if Bling refuses the token before its time, renews once and tries again. */
export async function comAcessoAoBling<T>(
  req: FastifyRequest,
  bling: ClienteBling,
  chave: string,
  usar: (acessoValido: string) => Promise<T>,
): Promise<T> {
  const primeiro = await acesso(req, bling, chave);
  try {
    return await usar(primeiro);
  } catch (e) {
    if (!(e instanceof ErroDoBling)) throw e;
    if (e.tipo === 'fora_do_ar') throw new ErroHttp(502, MSG_FORA_DO_AR);
    const segundo = await acesso(req, bling, chave, primeiro);
    try {
      return await usar(segundo);
    } catch (e2) {
      if (e2 instanceof ErroDoBling && e2.tipo === 'nao_autorizado') {
        throw new ErroHttp(409, MSG_EXPIROU);
      }
      if (e2 instanceof ErroDoBling) throw new ErroHttp(502, MSG_FORA_DO_AR);
      throw e2;
    }
  }
}
