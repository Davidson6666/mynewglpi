import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { rotasAuth } from './auth/rotas.js';
import { registrarAutorizacao } from './autorizacao.js';
import { rotasBusca } from './cadastros/busca.js';
import { rotasCarteira } from './cadastros/carteira.js';
import { rotasClientes } from './cadastros/clientes.js';
import { rotasMaquinas } from './cadastros/maquinas.js';
import { rotasImportacao } from './importacao/rotas.js';
import { rotasConfiguracao } from './chamados/configuracao.js';
import { rotasChamados } from './chamados/rotas.js';
import type { Config } from './config.js';
import type { Db } from './db/cliente.js';
import type { Mailer } from './email/email.js';
import { ErroHttp, registrarTratamentoDeErros } from './erros.js';
import { rotasUsuarios } from './usuarios/rotas.js';

export interface Dependencias {
  config: Config;
  db: Db;
  mailer: Mailer;
}

declare module 'fastify' {
  interface FastifyInstance {
    deps: Dependencias;
  }
}

// Never log credentials, tokens or cookies (criterion 7). Bodies are not logged at all.
export const REDACAO_LOG = [
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
];

export async function construirApp(
  deps: Dependencias,
  opcoes: { logger?: FastifyServerOptions['logger']; trustProxy?: boolean } = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opcoes.logger ?? false,
    trustProxy: opcoes.trustProxy ?? false,
    bodyLimit: 64 * 1024,
  });
  app.decorate('deps', deps);
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(helmet);
  await app.register(cookie);
  await app.register(rateLimit, {
    global: true,
    timeWindow: 60_000,
    max: (req) =>
      req.routeOptions.config.acesso?.tipo === 'publico'
        ? deps.config.LIMITE_PUBLICO_POR_MIN
        : deps.config.LIMITE_AUTENTICADO_POR_MIN,
    errorResponseBuilder: () =>
      new ErroHttp(429, 'Muitas solicitações em pouco tempo. Aguarde um minuto e tente de novo.'),
  });
  registrarTratamentoDeErros(app);
  registrarAutorizacao(app);

  app.get('/api/saude', { config: { acesso: { tipo: 'publico' } } }, async () => ({ ok: true }));
  rotasAuth(app);
  rotasUsuarios(app);
  rotasClientes(app);
  rotasMaquinas(app);
  rotasCarteira(app);
  rotasBusca(app);
  rotasImportacao(app);
  rotasChamados(app);
  rotasConfiguracao(app);
  return app;
}
