// The Bling routes (David, 2026-11-07), READ ONLY toward Bling. Off unless BLING_ATIVO=true (then 503). Connecting needs
// gerenciar_configuracoes; looking a customer up needs cadastrar_clientes. The answer of a look-up is a PROPOSAL of registration data
// (never an order, an invoice or a value): the team reviews it and applies what it wants through the normal forms.
import { idParamSchema } from '@glpi/shared';
import { eq } from 'drizzle-orm';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { naoEncontrado } from '../acesso.js';
import { registrarAuditoria } from '../auditoria.js';
import { exigir, usuarioObrigatorio } from '../autorizacao.js';
import { clientes } from '../db/schema.js';
import { ErroHttp } from '../erros.js';
import { ClienteBling, ErroDoBling, LimitadorDoBling, type ContatoDoBling } from './cliente.js';
import { comAcessoAoBling, estadoDaConexao, guardarTokens } from './servico.js';

const configurar = exigir('gerenciar_configuracoes');
const consultarCliente = exigir('cadastrar_clientes');
const ver = exigir('cadastrar_clientes', 'gerenciar_configuracoes');

const PRAZO_DO_STATE_MS = 10 * 60_000;
const MSG_DESLIGADO = 'A integração com o Bling está desligada neste ambiente.';

/** The `state` of the authorization: who started it and until when, signed, so only the same person can finish it. */
function assinarState(usuarioId: string, chave: string): string {
  const corpo = Buffer.from(
    JSON.stringify({
      u: usuarioId,
      e: Date.now() + PRAZO_DO_STATE_MS,
      n: randomBytes(8).toString('hex'),
    }),
  ).toString('base64url');
  const mac = createHmac('sha256', Buffer.from(chave, 'base64url'))
    .update(corpo)
    .digest('base64url');
  return `${corpo}.${mac}`;
}

function lerState(valor: string | undefined, chave: string): { u: string } | null {
  const [corpo, mac] = (valor ?? '').split('.');
  if (!corpo || !mac) return null;
  const esperado = Buffer.from(
    createHmac('sha256', Buffer.from(chave, 'base64url')).update(corpo).digest('base64url'),
  );
  const recebido = Buffer.from(mac);
  if (esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) return null;
  try {
    const d = JSON.parse(Buffer.from(corpo, 'base64url').toString('utf8')) as {
      u?: unknown;
      e?: unknown;
    };
    return typeof d.u === 'string' && typeof d.e === 'number' && d.e > Date.now()
      ? { u: d.u }
      : null;
  } catch {
    return null;
  }
}

const retornoQuerySchema = z.object({
  code: z.string().max(2000).optional(),
  state: z.string().max(2000).optional(),
  error: z.string().max(200).optional(),
});

export function rotasBling(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  /** The client of Bling, or the "off" answer. Built per call so a test can point it at a fake. */
  const preparar = () => {
    const c = app.deps.config;
    if (
      c.BLING_ATIVO !== 'true' ||
      !c.BLING_CLIENT_ID ||
      !c.BLING_CLIENT_SECRET ||
      !c.BLING_REDIRECT_URI ||
      !c.SEGREDOS_CHAVE
    ) {
      throw new ErroHttp(503, MSG_DESLIGADO);
    }
    const bling = new ClienteBling(
      {
        clientId: c.BLING_CLIENT_ID,
        clientSecret: c.BLING_CLIENT_SECRET,
        redirectUri: c.BLING_REDIRECT_URI,
      },
      app.deps.bling?.fetch ?? fetch,
      limitador,
    );
    return { bling, chave: c.SEGREDOS_CHAVE };
  };
  const limitador = new LimitadorDoBling(app.deps.bling?.intervaloMs);

  const voltar = (reply: FastifyReply, resultado: 'ok=1' | 'erro=1') =>
    reply
      .code(302)
      .header(
        'location',
        `${app.deps.config.APP_URL.replace(/\/$/, '')}/configuracoes/bling?${resultado}`,
      )
      .send();

  app.get('/api/bling/estado', { config: ver }, async (req) => {
    const u = usuarioObrigatorio(req);
    const c = app.deps.config;
    const ativo =
      c.BLING_ATIVO === 'true' &&
      Boolean(
        c.BLING_CLIENT_ID && c.BLING_CLIENT_SECRET && c.BLING_REDIRECT_URI && c.SEGREDOS_CHAVE,
      );
    const podeConectar = u.permissoes.includes('gerenciar_configuracoes');
    if (!ativo) return { ativo: false, conectado: false, conectadoEm: null, podeConectar };
    const { conectadoEm } = await estadoDaConexao(req);
    return { ativo: true, conectado: conectadoEm !== null, conectadoEm, podeConectar };
  });

  // Starts the authorization: answers the address of Bling the browser must go to.
  app.post('/api/bling/conectar', { config: configurar }, async (req) => {
    const { bling, chave } = preparar();
    return { url: bling.urlDeAutorizacao(assinarState(usuarioObrigatorio(req).id, chave)) };
  });

  // Where Bling sends the browser back (a top-level GET, so the session cookie goes along). Always answers with a redirect to the settings.
  app.get(
    '/api/bling/retorno',
    { config: configurar, schema: { querystring: retornoQuerySchema } },
    async (req, reply) => {
      const { bling, chave } = preparar();
      const u = usuarioObrigatorio(req);
      const { code, state, error } = req.query;
      const dono = lerState(state, chave);
      // Only the person who started it can finish it, within the time; anything else is dropped without calling Bling.
      if (error || !code || !dono || dono.u !== u.id) return voltar(reply, 'erro=1');
      try {
        const tokens = await bling.trocarCodigo(code);
        await guardarTokens(req, tokens, chave, true);
      } catch (e) {
        if (e instanceof ErroDoBling || e instanceof ErroHttp) return voltar(reply, 'erro=1');
        throw e;
      }
      await req.comoUsuario((tx) =>
        registrarAuditoria(tx, { acao: 'bling_conectado', usuarioId: u.id, ip: req.ip }),
      );
      return voltar(reply, 'ok=1');
    },
  );

  // Looks a customer up in Bling by its CNPJ. Only GETs to Bling; answers registration data as a proposal.
  app.post(
    '/api/clientes/:id/bling/consultar',
    { config: consultarCliente, schema: { params: idParamSchema } },
    async (req): Promise<{ encontrado: boolean; contato?: ContatoDoBling }> => {
      const { bling, chave } = preparar();
      const u = usuarioObrigatorio(req);
      const cliente = await req.comoUsuario(async (tx) => {
        const [c] = await tx
          .select({ cnpj: clientes.cnpj })
          .from(clientes)
          .where(eq(clientes.id, req.params.id));
        return c ?? null;
      });
      if (!cliente) return naoEncontrado(req, 'clientes', req.params.id);
      if (!cliente.cnpj) {
        throw new ErroHttp(
          400,
          'Este cliente não tem CNPJ cadastrado. Cadastre o CNPJ para buscar no Bling.',
        );
      }
      const cnpj = cliente.cnpj;
      const contato = await comAcessoAoBling(req, bling, chave, (acesso) =>
        bling.contatoPorCnpj(cnpj, acesso),
      );
      await req.comoUsuario((tx) =>
        registrarAuditoria(tx, {
          acao: 'bling_consultado',
          usuarioId: u.id,
          entidade: 'clientes',
          entidadeId: req.params.id,
          clienteId: req.params.id,
          ip: req.ip,
        }),
      );
      return contato ? { encontrado: true, contato } : { encontrado: false };
    },
  );
}
