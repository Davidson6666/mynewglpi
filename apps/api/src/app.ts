import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { LIMITES_ANEXO } from '@glpi/shared';
import type { Armazenamento } from './anexos/armazenamento.js';
import { rotasAgente } from './agente/rotas.js';
import { rotasAgenteEquipe } from './agente/equipe.js';
import { rotasDistribuicaoAgente } from './agente/distribuicao.js';
import { rotasPilotos } from './agente/pilotos.js';
import { rotasLotes } from './agente/lotes.js';
import type { Scanner } from './anexos/scanner.js';
import { rotasAcoesRemotas } from './agente/acoes.js';
import { rotasAjustes } from './agente/ajustes.js';
import { rotasPapelDeParede } from './agente/papel-de-parede.js';
import { rotasFicha } from './ficha/rotas.js';
import { rotasBling } from './bling/rotas.js';
import { rotasRede } from './rede/rotas.js';
import { rotasAgendamentos } from './agendamentos/rotas.js';
import { rotasBackup } from './backup/rotas.js';
import { rotasDiagnostico } from './diagnostico/rotas.js';
import { rotasUpgrade } from './upgrade/rotas.js';
import { rotasNfo } from './agente/nfo.js';
import { rotasPublicarVersaoAgente } from './agente/publicar-versao.js';
import { rotasOrcamentos } from './orcamentos/rotas.js';
import { rotasImplantacao } from './agente/implantacao.js';
import { rotasPessoasDaMaquina } from './agente/pessoas.js';
import { rotasPc } from './pc/rotas.js';
import { rotasPainelDoGestor } from './painel/gestor.js';
import { rotasArtigos } from './artigos/rotas.js';
import { rotasEquipamentos } from './equipamentos/rotas.js';
import { rotasQr } from './qr/rotas.js';
import { rotasFrota } from './frota/rotas.js';
import { rotasRelatorios } from './relatorios/rotas.js';
import { rotasRetencaoInventario } from './agente/retencao.js';
import { rotasAnexos } from './anexos/rotas.js';
import { rotasAuth } from './auth/rotas.js';
import { rotasPortalAcoes } from './portal/acoes.js';
import { rotasLgpd } from './lgpd/rotas.js';
import { rotasPortalAvisos } from './portal/avisos.js';
import { rotasEmergencia } from './publico/emergencia.js';
import { rotasPortalEmpresa } from './portal/empresa.js';
import { rotasPortal } from './portal/rotas.js';
import { categoriaDeLimite, registrarAutorizacao } from './autorizacao.js';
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
import { rotasEquipeCliente } from './usuarios/equipe-cliente.js';
import { rotasUsuarios } from './usuarios/rotas.js';

/** Attachment storage (stage 4). Absent when storage is not configured. */
export interface DependenciasAnexos {
  armazenamento: Armazenamento;
  /** Signs the 5-minute download links (32 bytes). */
  linkSecret: Buffer;
  /** Upload switch (ANEXOS_ENVIO_ATIVO). Off until a real scanner exists. */
  envioAtivo: boolean;
  /** The malware scanner, when one is configured (the wallpaper upload scans before it keeps the picture). */
  scanner?: Scanner;
}

export interface Dependencias {
  config: Config;
  db: Db;
  mailer: Mailer;
  anexos?: DependenciasAnexos;
  /** Only for tests: the function that reaches Bling (a fake) and the gap between calls. */
  bling?: { fetch?: typeof fetch; intervaloMs?: number };
  /** Clock for the customer portal (tests set a fixed time). Defaults to the real time. */
  agora?: () => Date;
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

/**
 * Request logging without the download-link token (a bearer-like value in the URL path):
 * `/api/anexos/baixar/<token>` is logged as `/api/anexos/baixar/[link]`.
 */
export function urlSemLink(url: string | undefined): string | undefined {
  return url?.replace(/(\/api\/anexos\/baixar\/)[^/?#]+/, '$1[link]');
}
export const SERIALIZADORES_LOG = {
  req(req: { method?: string; url?: string; host?: string; remoteAddress?: string }) {
    return {
      method: req.method,
      url: urlSemLink(req.url),
      host: req.host,
      remoteAddress: req.remoteAddress,
    };
  },
};

export async function construirApp(
  deps: Dependencias,
  opcoes: { logger?: FastifyServerOptions['logger']; trustProxy?: boolean } = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opcoes.logger ?? false,
    trustProxy: opcoes.trustProxy ?? false,
    bodyLimit: 64 * 1024,
    // The download link token travels in the path (about 230 characters).
    maxParamLength: 600,
  });
  app.decorate('deps', deps);
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(helmet);
  await app.register(cookie);
  // One file per request, at most 10 MB (docs/etapa-4.md); extra fields are ignored.
  await app.register(multipart, {
    limits: { fileSize: LIMITES_ANEXO.bytesPorArquivo, files: 1, fields: 5 },
  });
  await app.register(rateLimit, {
    global: true,
    timeWindow: 60_000,
    // One counter per category of route and address (categoriaDeLimite, docs/rotas.md).
    keyGenerator: (req) => `${categoriaDeLimite(req.routeOptions.config.acesso)}:${req.ip}`,
    max: (req) => {
      switch (categoriaDeLimite(req.routeOptions.config.acesso)) {
        case 'publico':
          return deps.config.LIMITE_PUBLICO_POR_MIN;
        case 'agente':
          return deps.config.LIMITE_AGENTE_POR_MIN;
        case 'sessao':
          return deps.config.LIMITE_AUTENTICADO_POR_MIN;
      }
    },
    errorResponseBuilder: () =>
      new ErroHttp(429, 'Muitas solicitações em pouco tempo. Aguarde um minuto e tente de novo.'),
  });
  // Nothing under /api may be kept by a browser or proxy cache unless the route says so (only the
  // public emergency data does): authenticated answers hold customer data, and a shared device
  // must not keep it after logout.
  app.addHook('onSend', async (req, reply, payload) => {
    if (req.url.startsWith('/api/') && !reply.hasHeader('cache-control')) {
      reply.header('cache-control', 'no-store');
    }
    return payload;
  });
  registrarTratamentoDeErros(app);
  registrarAutorizacao(app);

  app.get('/api/saude', { config: { acesso: { tipo: 'publico' } } }, async () => ({ ok: true }));
  rotasAuth(app);
  rotasUsuarios(app);
  rotasEquipeCliente(app);
  rotasClientes(app);
  rotasMaquinas(app);
  rotasAgenteEquipe(app);
  rotasRetencaoInventario(app);
  rotasDistribuicaoAgente(app);
  rotasPilotos(app);
  rotasLotes(app);
  rotasImplantacao(app);
  rotasAcoesRemotas(app);
  rotasAjustes(app);
  rotasPapelDeParede(app);
  rotasFicha(app);
  rotasBling(app);
  rotasRede(app);
  rotasAgendamentos(app);
  rotasBackup(app);
  rotasDiagnostico(app);
  rotasUpgrade(app);
  rotasNfo(app);
  rotasPublicarVersaoAgente(app);
  rotasOrcamentos(app);
  rotasPessoasDaMaquina(app);
  rotasPc(app);
  rotasPainelDoGestor(app);
  rotasRelatorios(app);
  rotasFrota(app);
  rotasArtigos(app);
  rotasEquipamentos(app);
  rotasQr(app);
  rotasAgente(app);
  rotasCarteira(app);
  rotasBusca(app);
  rotasImportacao(app);
  rotasChamados(app);
  rotasAnexos(app);
  rotasPortal(app);
  rotasPortalAcoes(app);
  rotasPortalEmpresa(app);
  rotasPortalAvisos(app);
  rotasEmergencia(app);
  rotasLgpd(app);
  rotasConfiguracao(app);
  return app;
}
