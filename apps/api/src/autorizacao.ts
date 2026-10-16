import type { Permissao } from '@glpi/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { UsuarioAtual } from './auth/sessoes.js';
import { validarSessao } from './auth/sessoes.js';
import { comoUsuario, type Tx } from './db/cliente.js';
import { ErroHttp, MENSAGENS } from './erros.js';

/**
 * Authorization middleware.
 *
 * Every route declares `config.acesso`; a route without it makes the server fail at
 * startup (fail closed). Access kinds:
 *   publico      - no session needed (login, password recovery, invitation acceptance)
 *   autenticado  - any valid session
 *   permissao    - a valid session holding at least one of the listed permissions
 *
 * Usage:  app.post('/x', { config: exigir('gerenciar_usuarios') }, handler)
 *
 * Handlers must reach the database through `req.comoUsuario(fn)`, which runs inside a
 * transaction with app.usuario_id set, so RLS applies on top of this check.
 */
export type Acesso =
  { tipo: 'publico' } | { tipo: 'autenticado' } | { tipo: 'permissao'; qualquer: Permissao[] };

export const publico = { acesso: { tipo: 'publico' } as Acesso };
export const autenticado = { acesso: { tipo: 'autenticado' } as Acesso };
export function exigir(...qualquer: [Permissao, ...Permissao[]]): { acesso: Acesso } {
  return { acesso: { tipo: 'permissao', qualquer } };
}

export const COOKIE_SESSAO = 'glpi_sessao';

declare module 'fastify' {
  interface FastifyContextConfig {
    acesso?: Acesso;
  }
  interface FastifyRequest {
    usuario: UsuarioAtual | null;
    comoUsuario<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  }
}

export function usuarioObrigatorio(req: FastifyRequest): UsuarioAtual {
  if (!req.usuario) throw new ErroHttp(401, MENSAGENS.naoAutenticado);
  return req.usuario;
}

export function registrarAutorizacao(app: FastifyInstance): void {
  app.decorateRequest('usuario', null);
  app.decorateRequest('comoUsuario', function <
    T,
  >(this: FastifyRequest, fn: (tx: Tx) => Promise<T>) {
    return comoUsuario(app.deps.db, this.usuario?.id ?? null, fn);
  });

  app.addHook('onRoute', (rota) => {
    if (!rota.config?.acesso) {
      throw new Error(`Route ${rota.method} ${rota.url} has no config.acesso`);
    }
  });

  // CSRF defense in depth (cookies are already SameSite=Strict): a browser always sends
  // Origin on state-changing requests; reject when it does not match the app URL.
  const origemPermitida = new URL(app.deps.config.APP_URL).origin;
  app.addHook('onRequest', async (req) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origem = req.headers.origin;
      if (origem !== undefined && origem !== origemPermitida) {
        throw new ErroHttp(403, MENSAGENS.origemInvalida);
      }
    }
    const token = req.cookies[COOKIE_SESSAO];
    if (token) req.usuario = await validarSessao(app.deps.db, app.deps.config, token);
  });

  app.addHook('preHandler', async (req: FastifyRequest, _reply: FastifyReply) => {
    const acesso = req.routeOptions.config.acesso;
    if (!acesso) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
    if (acesso.tipo === 'publico') return;
    if (!req.usuario) throw new ErroHttp(401, MENSAGENS.naoAutenticado);
    if (acesso.tipo === 'permissao') {
      const tem = new Set(req.usuario.permissoes);
      if (!acesso.qualquer.some((p) => tem.has(p))) {
        throw new ErroHttp(403, MENSAGENS.semPermissao);
      }
    }
  });
}
