import { scannerFalso } from '../../src/anexos/scanner.js';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { Writable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { construirApp, REDACAO_LOG, SERIALIZADORES_LOG } from '../../src/app.js';
import { carregarConfig, type Config } from '../../src/config.js';
import { MailerMemoria } from '../../src/email/email.js';
import { codigoMfaAtual, gerarSegredoMfa } from '../../src/seguranca/mfa.js';
import { gerarHashSenha } from '../../src/seguranca/senha.js';
import { cifrar } from '../../src/seguranca/tokens.js';
import { armazenamentoTeste } from './armazenamento.js';
import { app as conexaoApp, criarUsuario, type NovoUsuario } from './db.js';

export const SENHA = 'senha-de-teste-forte-123';
let hashSenha: Promise<string> | undefined;

export const config: Config = carregarConfig({
  ...process.env,
  NODE_ENV: 'test',
  DATABASE_URL: process.env.TEST_DATABASE_URL,
  APP_URL: 'http://localhost:5173',
  // The suites log in many times per minute from 127.0.0.1; the limiter has its own test.
  LIMITE_PUBLICO_POR_MIN: '100000',
  LIMITE_AUTENTICADO_POR_MIN: '100000',
});
export const ORIGEM = 'http://localhost:5173';

export interface AppTeste {
  app: FastifyInstance;
  mailer: MailerMemoria;
  logs: string[];
}

/** Secret of the test download links. */
export const SEGREDO_LINK = Buffer.alloc(32, 7);

/** `envioAnexos` is the upload switch (off by default, like production). */
export async function criarAppTeste(
  opcoes: {
    envioAnexos?: boolean;
    agora?: () => Date;
    config?: Partial<Config>;
    /** A fake for the calls to Bling (the gap between calls is 0 in tests). */
    blingFetch?: typeof fetch;
  } = {},
): Promise<AppTeste> {
  const mailer = new MailerMemoria();
  const logs: string[] = [];
  const destino = new Writable({
    write(chunk: Buffer, _enc, cb) {
      logs.push(chunk.toString());
      cb();
    },
  });
  // The API under test connects as glpi_app, like production.
  const app = await construirApp(
    {
      config: { ...config, ...opcoes.config },
      db: conexaoApp.db,
      mailer,
      agora: opcoes.agora,
      ...(opcoes.blingFetch ? { bling: { fetch: opcoes.blingFetch, intervaloMs: 0 } } : {}),
      anexos: {
        armazenamento: armazenamentoTeste(),
        linkSecret: SEGREDO_LINK,
        envioAtivo: opcoes.envioAnexos ?? false,
        scanner: scannerFalso,
      },
    },
    {
      logger: {
        level: 'trace',
        redact: REDACAO_LOG,
        serializers: SERIALIZADORES_LOG,
        stream: destino,
      },
    },
  );
  return { app, mailer, logs };
}

/** Creates a user with a real password hash (and an enrolled MFA secret for team users). */
export async function criarUsuarioComSenha(n: NovoUsuario & { semMfa?: boolean }) {
  hashSenha ??= gerarHashSenha(SENHA);
  const equipe = (n.tipo ?? (n.perfis.includes('cliente') ? 'cliente' : 'equipe')) === 'equipe';
  const segredo = equipe && !n.semMfa ? gerarSegredoMfa() : null;
  const u = await criarUsuario({
    ...n,
    senhaHash: await hashSenha,
    mfaAtivo: segredo !== null,
    mfaSegredo: segredo ? cifrar(segredo, config.MFA_ENCRYPTION_KEY) : null,
  });
  return { ...u, segredo };
}

export type Cookies = Record<string, string>;

export function cookiesDe(r: LightMyRequestResponse, anteriores: Cookies = {}): Cookies {
  const c = { ...anteriores };
  for (const k of r.cookies as { name: string; value: string }[]) c[k.name] = k.value;
  return c;
}

export function post(app: FastifyInstance, url: string, payload?: object, cookies?: Cookies) {
  return app.inject({
    method: 'POST',
    url,
    payload: payload ?? {},
    cookies: cookies ?? {},
    headers: { origin: ORIGEM },
  });
}

export function get(app: FastifyInstance, url: string, cookies?: Cookies) {
  return app.inject({ method: 'GET', url, cookies: cookies ?? {} });
}

/** Full login through the API (password + TOTP when enrolled). Returns the cookies. */
export async function entrar(
  app: FastifyInstance,
  u: { email: string; segredo: string | null },
  cookies: Cookies = {},
): Promise<Cookies> {
  const r1 = await post(app, '/api/auth/login', { email: u.email, senha: SENHA }, cookies);
  if (r1.statusCode !== 200) throw new Error(`login failed: ${r1.statusCode} ${r1.body}`);
  let c = cookiesDe(r1, cookies);
  if (r1.json<{ etapa: string }>().etapa === 'mfa') {
    if (!u.segredo) throw new Error('MFA required but no secret');
    const r2 = await post(app, '/api/auth/mfa', { codigo: codigoMfaAtual(u.segredo, u.email) }, c);
    if (r2.statusCode !== 200) throw new Error(`mfa failed: ${r2.statusCode} ${r2.body}`);
    c = cookiesDe(r2, c);
  }
  if (!c.glpi_sessao) throw new Error('no session cookie');
  return c;
}

export async function usuarioLogado(app: FastifyInstance, n: NovoUsuario) {
  const u = await criarUsuarioComSenha(n);
  return { usuario: u, cookies: await entrar(app, u) };
}

/** POST of one file as multipart/form-data. */
export function enviarArquivo(
  app: FastifyInstance,
  url: string,
  cookies: Cookies | undefined,
  nome: string,
  conteudo: Buffer,
) {
  const limite = `----teste${randomUUID()}`;
  const CRLF = '\r\n';
  const payload = Buffer.concat([
    Buffer.from(
      [
        `--${limite}`,
        `Content-Disposition: form-data; name="arquivo"; filename="${nome}"`,
        'Content-Type: application/octet-stream',
        '',
        '',
      ].join(CRLF),
    ),
    conteudo,
    Buffer.from(`${CRLF}--${limite}--${CRLF}`),
  ]);
  return app.inject({
    method: 'POST',
    url,
    payload,
    cookies: cookies ?? {},
    headers: { origin: ORIGEM, 'content-type': `multipart/form-data; boundary=${limite}` },
  });
}
