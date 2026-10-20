import type { Permissao } from '@glpi/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { UsuarioAtual } from './auth/sessoes.js';
import { validarSessao } from './auth/sessoes.js';
import { comoUsuario, type Tx } from './db/cliente.js';
import { ErroHttp, MENSAGENS } from './erros.js';
import { hashToken } from './seguranca/tokens.js';

/**
 * Authorization middleware.
 *
 * Every route declares `config.acesso`; a route without it makes the server fail at
 * startup (fail closed). Access kinds:
 *   publico      - no session needed (login, password recovery, invitation acceptance)
 *   autenticado  - a valid session
 *   permissao    - a valid session holding at least one of the listed permissions
 *   agente       - the collection agent: "Authorization: Bearer <token>" plus the machine
 *                  fingerprint header. NEVER a session: cookies are ignored on these routes, and
 *                  the token is checked by the database function the handler calls (the token
 *                  decides the machine; nothing the agent sends does).
 *
 * Customer users are denied by default (403) on every route that does not say `cliente: true`
 * (docs/etapa-4.md). The team's routes can therefore never leak to a customer, even a future
 * one: opening a route to customers is an explicit act (`exigirCliente`, `autenticadoCliente`),
 * and the customer-facing API lives under /api/portal. The check runs before validation, so a
 * customer never gets a hint about a team route through a validation message.
 *
 * Usage:  app.post('/x', { config: exigir('gerenciar_usuarios') }, handler)
 *
 * Handlers must reach the database through `req.comoUsuario(fn)`, which runs inside a
 * transaction with app.usuario_id set, so RLS applies on top of this check.
 */
export type Acesso =
  | { tipo: 'publico' }
  | { tipo: 'agente' }
  | { tipo: 'autenticado'; cliente?: boolean }
  | { tipo: 'permissao'; qualquer: Permissao[]; cliente?: boolean };

/**
 * Request counter of a route (docs/rotas.md). Each category has ITS OWN counter per address, with its
 * own allowance, so one kind of traffic can never eat another's: a machine agent's small allowance is
 * not consumed by a person browsing from the same address, nor the other way round.
 *
 * Every access kind must say here which category it belongs to: the switch is exhaustive, so a new
 * access kind does not compile until someone chooses.
 */
export type CategoriaDeLimite = 'publico' | 'agente' | 'sessao';
export const CATEGORIAS_DE_LIMITE: readonly CategoriaDeLimite[] = ['publico', 'agente', 'sessao'];

export function categoriaDeLimite(acesso: Acesso | undefined): CategoriaDeLimite {
  // A route without `acesso` cannot exist (the server refuses to start), so this is the strictest
  // category that is not a machine: the same as a session.
  if (!acesso) return 'sessao';
  switch (acesso.tipo) {
    case 'publico':
      return 'publico';
    case 'agente':
      return 'agente';
    case 'autenticado':
    case 'permissao':
      return 'sessao';
    default: {
      const nunca: never = acesso;
      return nunca;
    }
  }
}

export const publico = { acesso: { tipo: 'publico' } as Acesso };
/** The collection agent (stage 5): a machine token, never a session. */
export const agente = { acesso: { tipo: 'agente' } as Acesso };
/** Any valid session of the TEAM. Customer users get 403. */
export const autenticado = { acesso: { tipo: 'autenticado' } as Acesso };
/** Any valid session, customers included (login state, logout, downloads). */
export const autenticadoCliente = { acesso: { tipo: 'autenticado', cliente: true } as Acesso };
/** Team users holding one of the permissions. Customer users get 403. */
export function exigir(...qualquer: [Permissao, ...Permissao[]]): { acesso: Acesso } {
  return { acesso: { tipo: 'permissao', qualquer } };
}
/** Team or customer users holding one of the permissions (portal, attachments, own team). */
export function exigirCliente(...qualquer: [Permissao, ...Permissao[]]): { acesso: Acesso } {
  return { acesso: { tipo: 'permissao', qualquer, cliente: true } };
}

export const COOKIE_SESSAO = 'glpi_sessao';

declare module 'fastify' {
  interface FastifyContextConfig {
    acesso?: Acesso;
  }
  interface FastifyInstance {
    rotasRegistradas: RotaRegistrada[];
  }
  interface FastifyRequest {
    usuario: UsuarioAtual | null;
    comoUsuario<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
    /** Only on 'agente' routes: hashes of the token and of the machine fingerprint sent. */
    credencialAgente: { tokenHash: string; impressao: string } | null;
  }
}

const TOKEN_AGENTE = /^cba_[A-Za-z0-9_-]{43}$/;
const IMPRESSAO_AGENTE = /^[0-9a-f]{64}$/;

/** Reads "Authorization: Bearer cba_<token>" and "X-Agente-Impressao: <64 hex>". */
function lerCredencialAgente(req: FastifyRequest): FastifyRequest['credencialAgente'] {
  const autorizacao = req.headers.authorization;
  const impressao = req.headers['x-agente-impressao'];
  if (typeof autorizacao !== 'string' || typeof impressao !== 'string') return null;
  const [esquema, token, resto] = autorizacao.split(' ');
  if (esquema !== 'Bearer' || !token || resto !== undefined) return null;
  if (!TOKEN_AGENTE.test(token) || !IMPRESSAO_AGENTE.test(impressao)) return null;
  return { tokenHash: hashToken(token), impressao };
}

export function usuarioObrigatorio(req: FastifyRequest): UsuarioAtual {
  if (!req.usuario) throw new ErroHttp(401, MENSAGENS.naoAutenticado);
  return req.usuario;
}

/** Every registered route and its access rule (read by the tests that guard customer access). */
export interface RotaRegistrada {
  metodo: string;
  url: string;
  acesso: Acesso;
}

export function registrarAutorizacao(app: FastifyInstance): void {
  const registradas: RotaRegistrada[] = [];
  app.decorate('rotasRegistradas', registradas);
  app.decorateRequest('usuario', null);
  app.decorateRequest('credencialAgente', null);
  app.decorateRequest('comoUsuario', function <
    T,
  >(this: FastifyRequest, fn: (tx: Tx) => Promise<T>) {
    return comoUsuario(app.deps.db, this.usuario?.id ?? null, fn);
  });

  app.addHook('onRoute', (rota) => {
    if (!rota.config?.acesso) {
      throw new Error(`Route ${rota.method} ${rota.url} has no config.acesso`);
    }
    for (const metodo of [rota.method].flat()) {
      registradas.push({ metodo, url: rota.url, acesso: rota.config.acesso });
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

  // preValidation, not preHandler: nobody is told anything about a route (validation errors
  // included) before being allowed to use it.
  app.addHook('preValidation', async (req: FastifyRequest, _reply: FastifyReply) => {
    const acesso = req.routeOptions.config.acesso;
    if (!acesso) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
    if (acesso.tipo === 'publico') return;
    if (acesso.tipo === 'agente') {
      // The cookie never counts here, even a valid one: a person's session is not a machine.
      req.usuario = null;
      req.credencialAgente = lerCredencialAgente(req);
      if (!req.credencialAgente) throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
      return;
    }
    if (!req.usuario) throw new ErroHttp(401, MENSAGENS.naoAutenticado);
    // Deny by default for customers: only routes that opted in. The answer is the very same
    // 404 an unknown route gets, so a customer cannot tell a team route from a route that
    // does not exist, nor learn how the team side is organized.
    if (req.usuario.tipo === 'cliente' && !acesso.cliente) {
      throw new ErroHttp(404, MENSAGENS.naoEncontrado);
    }
    if (acesso.tipo === 'permissao') {
      const tem = new Set(req.usuario.permissoes);
      if (!acesso.qualquer.some((p) => tem.has(p))) {
        throw new ErroHttp(403, MENSAGENS.semPermissao);
      }
    }
  });
}
