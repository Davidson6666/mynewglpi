import {
  aceitarConviteSchema,
  loginSchema,
  mfaSchema,
  recuperarSenhaSchema,
  redefinirSenhaSchema,
  type ResultadoLogin,
} from '@glpi/shared';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { registrarAuditoria } from '../auditoria.js';
import { autenticadoCliente, COOKIE_SESSAO, publico, usuarioObrigatorio } from '../autorizacao.js';
import { comoUsuario } from '../db/cliente.js';
import { redefinicoesSenha, sessoesLogin, usuarios } from '../db/schema.js';
import { descreverDispositivo, emailNovoDispositivo, emailRecuperacao } from '../email/modelos.js';
import { ErroHttp } from '../erros.js';
import { gerarSegredoMfa, urlOtpauth, verificarCodigoMfa } from '../seguranca/mfa.js';
import { gerarHashSenha, verificarSenha } from '../seguranca/senha.js';
import {
  cifrar,
  criarDesafio,
  decifrar,
  gerarToken,
  hashToken,
  lerDesafio,
  type Desafio,
} from '../seguranca/tokens.js';
import { limparFalhas, motivoBloqueio, registrarFalha } from './limite.js';
import {
  carregarUsuario,
  criarSessao,
  montarSessaoUsuario,
  revogarSessoesDoUsuario,
} from './sessoes.js';

const COOKIE_DISPOSITIVO = 'glpi_dispositivo';
const COOKIE_DESAFIO = 'glpi_desafio';
const DESAFIO_MS = 5 * 60_000;

// Same text whether or not the e-mail exists (criteria 5 and 9).
export const MSG_CREDENCIAIS = 'E-mail ou senha incorretos.';
export const MSG_BLOQUEIO =
  'Muitas tentativas sem sucesso. Aguarde alguns minutos e tente de novo, ou use "Esqueci a senha".';
export const MSG_RECUPERACAO =
  'Se o e-mail estiver cadastrado, você vai receber um link para criar uma nova senha.';
const MSG_DESAFIO_EXPIRADO = 'O tempo para informar o código acabou. Entre de novo.';
const MSG_CODIGO = 'Código incorreto. Confira o aplicativo autenticador e tente de novo.';
const MSG_LINK_INVALIDO = 'Este link expirou ou já foi usado. Peça um novo.';
const MSG_LINK_PC_INVALIDO =
  'Este link venceu ou já foi usado. Clique de novo no atalho "Abrir chamado" do computador.';
const MSG_CONVITE_INVALIDO = 'Este convite expirou ou já foi usado. Peça um novo convite.';

const cookieSeguro = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' } as const;

/**
 * ONE log line with the real reason a link of the computer was refused (unknown, expired, another browser, access off), for whoever
 * looks at the server logs when a shortcut "does not open". The answer to the browser is the same for every cause and is NOT changed
 * by this. It never carries the link, its hash or the device cookie; `temCookieDeDispositivo` only says whether the browser SENT one
 * (a browser that does not keep cookies shows up here). A failure of the lookup is swallowed: it must never change the answer.
 */
async function registrarRecusaDoLinkPc(
  req: FastifyRequest,
  linkHash: string,
  dispositivoHash: string,
): Promise<void> {
  const { db } = req.server.deps;
  try {
    const r = await db.execute<{
      motivo: string;
      segundos: number | null;
      maquina_id: string | null;
    }>(sql`select * from pc_motivo_da_recusa(${linkHash}, ${dispositivoHash})`);
    const x = r.rows[0];
    req.log.warn(
      {
        motivo: x?.motivo ?? 'indefinido',
        segundos: x?.segundos ?? null,
        maquinaId: x?.maquina_id ?? null,
        temCookieDeDispositivo: Boolean(req.cookies[COOKIE_DISPOSITIVO]),
      },
      'pc link refused',
    );
  } catch {
    req.log.warn({ motivo: 'consulta_falhou' }, 'pc link refused');
  }
}

export function rotasAuth(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { db, config, mailer } = app.deps;

  function enviarSemFalhar(req: FastifyRequest, envio: Promise<void>): Promise<void> {
    return envio.catch((err: unknown) => req.log.error({ err }, 'e-mail delivery failed'));
  }

  async function concluirLogin(
    req: FastifyRequest,
    reply: FastifyReply,
    usuarioId: string,
  ): Promise<ResultadoLogin> {
    const u = await carregarUsuario(db, usuarioId);
    if (!u) throw new ErroHttp(401, MSG_CREDENCIAIS);

    const idDispositivo = req.cookies[COOKIE_DISPOSITIVO] ?? gerarToken();
    const dispositivoHash = hashToken(idDispositivo);

    const { token, expiraEm, avisar } = await db.transaction(async (tx) => {
      const anteriores = await tx
        .select({ dispositivo: sessoesLogin.dispositivo })
        .from(sessoesLogin)
        .where(eq(sessoesLogin.usuarioId, u.id));
      const novo = !anteriores.some((s) => s.dispositivo === dispositivoHash);
      const sessao = await criarSessao(tx, config, u, dispositivoHash, req.ip);
      await tx.update(usuarios).set({ ultimoLoginEm: new Date() }).where(eq(usuarios.id, u.id));
      await limparFalhas(tx, u.email);
      await registrarAuditoria(tx, {
        acao: 'login_sucesso',
        usuarioId: u.id,
        entidade: 'sessoes_login',
        ip: req.ip,
        detalhes: { dispositivo_novo: novo },
      });
      // The very first login (right after the invitation) is not an alert.
      return { ...sessao, avisar: novo && anteriores.length > 0 };
    });

    if (avisar) {
      await enviarSemFalhar(
        req,
        mailer.enviar(
          emailNovoDispositivo(
            u.email,
            descreverDispositivo(req.headers['user-agent']),
            new Date(),
          ),
        ),
      );
    }

    reply.setCookie(COOKIE_SESSAO, token, { ...cookieSeguro, expires: expiraEm });
    reply.setCookie(COOKIE_DISPOSITIVO, idDispositivo, {
      ...cookieSeguro,
      maxAge: 400 * 24 * 3600,
    });
    reply.clearCookie(COOKIE_DESAFIO, { ...cookieSeguro, path: '/api/auth' });
    return { etapa: 'concluido', usuario: await montarSessaoUsuario(db, u) };
  }

  function emitirDesafio(reply: FastifyReply, usuarioId: string, etapa: Desafio['etapa']): void {
    const valor = criarDesafio(
      { usuarioId, etapa, expiraEm: Date.now() + DESAFIO_MS },
      config.CHALLENGE_SECRET,
    );
    reply.setCookie(COOKIE_DESAFIO, valor, {
      ...cookieSeguro,
      path: '/api/auth',
      maxAge: DESAFIO_MS / 1000,
    });
  }

  // ---------- Login: step 1 (password) ----------
  app.post(
    '/api/auth/login',
    { config: publico, schema: { body: loginSchema } },
    async (req, reply) => {
      const { email, senha } = req.body;
      const [u] = await db.select().from(usuarios).where(eq(usuarios.email, email));

      const bloqueio = await motivoBloqueio(db, config, email, req.ip);
      if (bloqueio) {
        await comoUsuario(db, null, (tx) =>
          registrarAuditoria(tx, {
            acao: 'login_bloqueado',
            usuarioId: u?.id ?? null,
            ip: req.ip,
            detalhes: { motivo: bloqueio },
          }),
        );
        throw new ErroHttp(429, MSG_BLOQUEIO);
      }

      // The technical user of a computer (usuarios.maquina_id) has no password and no login: it is treated as unknown.
      const senhaOk = await verificarSenha(u && !u.maquinaId ? u.senhaHash : null, senha);
      if (!u || !senhaOk || !u.ativo || u.maquinaId) {
        await comoUsuario(db, null, async (tx) => {
          await registrarFalha(tx, email, req.ip);
          await registrarAuditoria(tx, {
            acao: 'login_falha',
            usuarioId: u?.id ?? null,
            ip: req.ip,
            detalhes: { motivo: u && senhaOk ? 'usuario_inativo' : 'credenciais_invalidas' },
          });
        });
        throw new ErroHttp(401, MSG_CREDENCIAIS);
      }

      if (u.mfaAtivo) {
        emitirDesafio(reply, u.id, 'mfa');
        return { etapa: 'mfa' } satisfies ResultadoLogin;
      }
      // MFA is mandatory for the team: enrol before the first session.
      if (u.tipo === 'equipe') {
        const segredo = gerarSegredoMfa();
        await db
          .update(usuarios)
          .set({ mfaSegredo: cifrar(segredo, config.MFA_ENCRYPTION_KEY) })
          .where(eq(usuarios.id, u.id));
        emitirDesafio(reply, u.id, 'mfa_cadastro');
        return {
          etapa: 'mfa_cadastro',
          otpauthUrl: urlOtpauth(segredo, u.email),
          segredo,
        } satisfies ResultadoLogin;
      }
      return concluirLogin(req, reply, u.id);
    },
  );

  // ---------- Login: step 2 (TOTP code, or enrolment confirmation) ----------
  app.post(
    '/api/auth/mfa',
    { config: publico, schema: { body: mfaSchema } },
    async (req, reply) => {
      const desafio = lerDesafio(req.cookies[COOKIE_DESAFIO], config.CHALLENGE_SECRET);
      if (!desafio) throw new ErroHttp(401, MSG_DESAFIO_EXPIRADO);

      const [u] = await db.select().from(usuarios).where(eq(usuarios.id, desafio.usuarioId));
      if (!u || !u.ativo || !u.mfaSegredo) throw new ErroHttp(401, MSG_DESAFIO_EXPIRADO);

      if (await motivoBloqueio(db, config, u.email, req.ip)) throw new ErroHttp(429, MSG_BLOQUEIO);

      const segredo = decifrar(u.mfaSegredo, config.MFA_ENCRYPTION_KEY);
      if (!verificarCodigoMfa(segredo, u.email, req.body.codigo)) {
        await comoUsuario(db, null, async (tx) => {
          // Counts towards the same lockout as passwords, so codes cannot be brute-forced.
          await registrarFalha(tx, u.email, req.ip);
          await registrarAuditoria(tx, {
            acao: 'login_falha',
            usuarioId: u.id,
            ip: req.ip,
            detalhes: { motivo: 'mfa_invalido' },
          });
        });
        throw new ErroHttp(401, MSG_CODIGO);
      }

      if (desafio.etapa === 'mfa_cadastro' && !u.mfaAtivo) {
        await comoUsuario(db, null, async (tx) => {
          await tx.update(usuarios).set({ mfaAtivo: true }).where(eq(usuarios.id, u.id));
          await registrarAuditoria(tx, { acao: 'mfa_ativado', usuarioId: u.id, ip: req.ip });
        });
      }
      return concluirLogin(req, reply, u.id);
    },
  );

  // ---------- Session ----------
  app.get('/api/auth/sessao', { config: autenticadoCliente }, async (req) => {
    return montarSessaoUsuario(db, usuarioObrigatorio(req));
  });

  app.post('/api/auth/logout', { config: autenticadoCliente }, async (req, reply) => {
    const u = usuarioObrigatorio(req);
    await req.comoUsuario(async (tx) => {
      await tx
        .update(sessoesLogin)
        .set({ revogadaEm: new Date() })
        .where(eq(sessoesLogin.id, u.sessaoId));
      await registrarAuditoria(tx, { acao: 'logout', usuarioId: u.id, ip: req.ip });
    });
    reply.clearCookie(COOKIE_SESSAO, cookieSeguro);
    return reply.status(204).send();
  });

  // ---------- Password recovery ----------
  async function processarRecuperacao(email: string): Promise<void> {
    const [u] = await db
      .select()
      .from(usuarios)
      .where(and(eq(usuarios.email, email), eq(usuarios.ativo, true), isNull(usuarios.maquinaId)));
    if (!u) return;
    // At most 3 links per 15 minutes per account, to avoid e-mail flooding.
    const [recentes] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(redefinicoesSenha)
      .where(
        and(
          eq(redefinicoesSenha.usuarioId, u.id),
          gt(redefinicoesSenha.criadaEm, new Date(Date.now() - 15 * 60_000)),
        ),
      );
    if ((recentes?.n ?? 0) >= 3) return;
    await enviarLinkRedefinicao(u.id, u.email);
  }

  async function enviarLinkRedefinicao(usuarioId: string, email: string): Promise<void> {
    const token = gerarToken();
    await db.transaction(async (tx) => {
      // Only the newest link is valid.
      await tx
        .update(redefinicoesSenha)
        .set({ usadoEm: new Date() })
        .where(and(eq(redefinicoesSenha.usuarioId, usuarioId), isNull(redefinicoesSenha.usadoEm)));
      await tx.insert(redefinicoesSenha).values({
        usuarioId,
        tokenHash: hashToken(token),
        expiraEm: new Date(Date.now() + config.RECUPERACAO_SENHA_MIN * 60_000),
      });
    });
    await mailer.enviar(
      emailRecuperacao(
        email,
        `${config.APP_URL}/redefinir-senha#token=${token}`,
        config.RECUPERACAO_SENHA_MIN,
      ),
    );
  }
  app.decorate('enviarLinkRedefinicao', enviarLinkRedefinicao);

  app.post(
    '/api/auth/recuperar-senha',
    { config: publico, schema: { body: recuperarSenhaSchema } },
    async (req, reply) => {
      // Processed in the background: the response is identical in content and timing
      // whether or not the account exists (criterion 9). Works even while login is locked.
      void processarRecuperacao(req.body.email).catch((err: unknown) =>
        req.log.error({ err }, 'password recovery failed'),
      );
      return reply.status(202).send({ mensagem: MSG_RECUPERACAO });
    },
  );

  app.post(
    '/api/auth/redefinir-senha',
    { config: publico, schema: { body: redefinirSenhaSchema } },
    async (req, reply) => {
      const tokenHash = hashToken(req.body.token);
      // Cheap check first: Argon2 only runs for a token that exists, so random tokens
      // cannot be used to burn CPU. The UPDATE below re-checks it atomically.
      const [valido] = await db
        .select({ id: redefinicoesSenha.id })
        .from(redefinicoesSenha)
        .where(
          and(
            eq(redefinicoesSenha.tokenHash, tokenHash),
            isNull(redefinicoesSenha.usadoEm),
            gt(redefinicoesSenha.expiraEm, sql`now()`),
          ),
        );
      if (!valido) throw new ErroHttp(400, MSG_LINK_INVALIDO);
      const senhaHash = await gerarHashSenha(req.body.senha);
      const ok = await db.transaction(async (tx) => {
        const [r] = await tx
          .update(redefinicoesSenha)
          .set({ usadoEm: new Date() })
          .where(
            and(
              eq(redefinicoesSenha.tokenHash, tokenHash),
              isNull(redefinicoesSenha.usadoEm),
              gt(redefinicoesSenha.expiraEm, sql`now()`),
            ),
          )
          .returning();
        if (!r) return false;
        const [u] = await tx
          .update(usuarios)
          .set({ senhaHash })
          .where(and(eq(usuarios.id, r.usuarioId), eq(usuarios.ativo, true)))
          .returning();
        if (!u) return false;
        await revogarSessoesDoUsuario(tx, u.id);
        // A successful reset also lifts a lockout on the account.
        await limparFalhas(tx, u.email);
        await registrarAuditoria(tx, { acao: 'senha_redefinida', usuarioId: u.id, ip: req.ip });
        return true;
      });
      if (!ok) throw new ErroHttp(400, MSG_LINK_INVALIDO);
      return reply.status(204).send();
    },
  );

  // ---------- Invitation acceptance (anonymous) ----------
  app.post(
    '/api/convites/consultar',
    { config: publico, schema: { body: z.object({ token: z.string().min(20).max(200) }) } },
    async (req) => {
      const r = await db.execute<{ email: string; valido: boolean }>(
        sql`select * from consultar_convite(${hashToken(req.body.token)})`,
      );
      const c = r.rows[0];
      if (!c || !c.valido) throw new ErroHttp(400, MSG_CONVITE_INVALIDO);
      return { email: c.email };
    },
  );

  // ---------- The portal of a computer: the link made by the agent opens a short session (docs/acesso-pelo-pc.md) ----------
  app.post(
    '/api/pc/entrar',
    {
      config: publico,
      schema: { body: z.object({ token: z.string().min(20).max(200) }).strict() },
    },
    async (req, reply) => {
      const idDispositivo = req.cookies[COOKIE_DISPOSITIVO] ?? gerarToken();
      // The first browser to use the link keeps it for the minutes it lives; another browser is told it was used (same answer as unknown).
      const r = await db.execute<{ id: string | null }>(
        sql`select pc_consumir_link(${hashToken(req.body.token)}, ${req.ip}::inet, ${hashToken(idDispositivo)}) as id`,
      );
      const usuarioId = r.rows[0]?.id ?? null;
      const u = usuarioId ? await carregarUsuario(db, usuarioId) : null;
      if (!u?.maquina) {
        await registrarRecusaDoLinkPc(req, hashToken(req.body.token), hashToken(idDispositivo));
        throw new ErroHttp(400, MSG_LINK_PC_INVALIDO);
      }
      const { token, expiraEm } = await db.transaction((tx) =>
        criarSessao(tx, config, u, hashToken(idDispositivo), req.ip),
      );
      reply.setCookie(COOKIE_SESSAO, token, { ...cookieSeguro, expires: expiraEm });
      reply.setCookie(COOKIE_DISPOSITIVO, idDispositivo, {
        ...cookieSeguro,
        maxAge: 400 * 24 * 3600,
      });
      return reply.status(204).send();
    },
  );

  app.post(
    '/api/convites/aceitar',
    { config: publico, schema: { body: aceitarConviteSchema } },
    async (req, reply) => {
      const tokenHash = hashToken(req.body.token);
      // Cheap check first (see redefinir-senha); aceitar_convite re-checks atomically.
      const consulta = await db.execute<{ valido: boolean }>(
        sql`select valido from consultar_convite(${tokenHash})`,
      );
      if (!consulta.rows[0]?.valido) throw new ErroHttp(400, MSG_CONVITE_INVALIDO);
      const senhaHash = await gerarHashSenha(req.body.senha);
      let id: string | null;
      try {
        const r = await db.execute<{ id: string | null }>(
          sql`select aceitar_convite(${tokenHash}, ${req.body.nome}, ${senhaHash}, ${req.ip}::inet) as id`,
        );
        id = r.rows[0]?.id ?? null;
      } catch (err) {
        if ((err as { cause?: { code?: string } }).cause?.code === '23505') {
          throw new ErroHttp(409, 'Já existe uma conta com este e-mail. Use "Esqueci a senha".');
        }
        throw err;
      }
      if (!id) throw new ErroHttp(400, MSG_CONVITE_INVALIDO);
      return reply.status(201).send({ mensagem: 'Conta criada. Agora é só entrar.' });
    },
  );
}

declare module 'fastify' {
  interface FastifyInstance {
    enviarLinkRedefinicao(usuarioId: string, email: string): Promise<void>;
  }
}
