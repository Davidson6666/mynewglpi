import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MSG_BLOQUEIO, MSG_CREDENCIAIS, MSG_RECUPERACAO } from '../src/auth/rotas.js';
import {
  auditoria,
  redefinicoesSenha,
  sessoesLogin,
  tentativasLogin,
  usuarios,
} from '../src/db/schema.js';
import type { MailerMemoria } from '../src/email/email.js';
import { codigoMfaAtual } from '../src/seguranca/mfa.js';
import {
  SENHA,
  config,
  cookiesDe,
  criarAppTeste,
  criarUsuarioComSenha,
  entrar,
  get,
  post,
  usuarioLogado,
} from './helpers/app.js';
import { criarCliente, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let app: FastifyInstance;
let mailer: MailerMemoria;
let logs: string[];

beforeAll(async () => {
  ({ app, mailer, logs } = await criarAppTeste());
});
afterAll(async () => {
  await app.close();
  await encerrarConexoes();
});
beforeEach(async () => {
  await limparBanco();
  mailer.enviadas = [];
});

async function usuarioCliente() {
  const c = await criarCliente();
  return criarUsuarioComSenha({ perfis: ['cliente'], clientes: [c.id] });
}

describe('login', () => {
  it('session cookie is httpOnly, secure and sameSite=strict (criterion 8)', async () => {
    const u = await usuarioCliente();
    const r = await post(app, '/api/auth/login', { email: u.email, senha: SENHA });
    expect(r.statusCode).toBe(200);
    expect(r.json().etapa).toBe('concluido');
    const sessao = (
      r.cookies as { name: string; httpOnly?: boolean; secure?: boolean; sameSite?: string }[]
    ).find((c) => c.name === 'glpi_sessao');
    expect(sessao).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict' });
  });

  it('wrong password and unknown e-mail get the same answer', async () => {
    const u = await usuarioCliente();
    const errada = await post(app, '/api/auth/login', {
      email: u.email,
      senha: 'outra-senha-qualquer',
    });
    const inexistente = await post(app, '/api/auth/login', {
      email: 'ninguem@teste.local',
      senha: SENHA,
    });
    expect(errada.statusCode).toBe(401);
    expect(inexistente.statusCode).toBe(401);
    expect(errada.json()).toEqual({ mensagem: MSG_CREDENCIAIS });
    expect(inexistente.json()).toEqual(errada.json());
  });

  it('an inactive user with the right password gets the generic answer', async () => {
    const c = await criarCliente();
    const u = await criarUsuarioComSenha({ perfis: ['cliente'], clientes: [c.id], ativo: false });
    const r = await post(app, '/api/auth/login', { email: u.email, senha: SENHA });
    expect(r.statusCode).toBe(401);
    expect(r.json()).toEqual({ mensagem: MSG_CREDENCIAIS });
  });

  it('rejects invalid input with a pt-BR message', async () => {
    const r = await post(app, '/api/auth/login', { email: 'não é e-mail', senha: '' });
    expect(r.statusCode).toBe(400);
    expect(r.json().campos.email).toBe('Informe um e-mail válido.');
  });
});

describe('lockout (criterion 5)', () => {
  it('locks after the limit, with a message that does not reveal whether the e-mail exists', async () => {
    const u = await usuarioCliente();
    for (const email of [u.email, 'inexistente@teste.local']) {
      for (let i = 0; i < config.LOGIN_FALHAS_POR_EMAIL; i++) {
        expect(
          (await post(app, '/api/auth/login', { email, senha: 'errada-errada' })).statusCode,
        ).toBe(401);
      }
      const bloqueado = await post(app, '/api/auth/login', { email, senha: SENHA });
      expect(bloqueado.statusCode).toBe(429);
      expect(bloqueado.json()).toEqual({ mensagem: MSG_BLOQUEIO });
    }
  });

  it('lock expires after the configured time', async () => {
    const u = await usuarioCliente();
    for (let i = 0; i < config.LOGIN_FALHAS_POR_EMAIL; i++) {
      await post(app, '/api/auth/login', { email: u.email, senha: 'errada-errada' });
    }
    expect((await post(app, '/api/auth/login', { email: u.email, senha: SENHA })).statusCode).toBe(
      429,
    );
    const passado = new Date(Date.now() - (config.LOGIN_BLOQUEIO_MIN + 1) * 60_000);
    await owner.db.update(tentativasLogin).set({ ocorridaEm: passado });
    expect((await post(app, '/api/auth/login', { email: u.email, senha: SENHA })).statusCode).toBe(
      200,
    );
  });

  it('locks by IP across different e-mails', async () => {
    for (let i = 0; i < config.LOGIN_FALHAS_POR_IP; i++) {
      await post(app, '/api/auth/login', { email: `alvo${i}@teste.local`, senha: 'errada-errada' });
    }
    const u = await usuarioCliente();
    expect((await post(app, '/api/auth/login', { email: u.email, senha: SENHA })).statusCode).toBe(
      429,
    );
  });

  it('password recovery keeps working while locked, and a reset lifts the lock', async () => {
    const u = await usuarioCliente();
    for (let i = 0; i < config.LOGIN_FALHAS_POR_EMAIL; i++) {
      await post(app, '/api/auth/login', { email: u.email, senha: 'errada-errada' });
    }
    expect((await post(app, '/api/auth/recuperar-senha', { email: u.email })).statusCode).toBe(202);
    await vi.waitFor(() => expect(mailer.para(u.email)).toHaveLength(1));
    const token = /#token=([\w-]+)/.exec(mailer.para(u.email)[0]!.texto)![1]!;
    const nova = 'nova-senha-bem-forte-456';
    expect((await post(app, '/api/auth/redefinir-senha', { token, senha: nova })).statusCode).toBe(
      204,
    );
    expect((await post(app, '/api/auth/login', { email: u.email, senha: nova })).statusCode).toBe(
      200,
    );
  });

  it('failed attempts store no password and are audited', async () => {
    await post(app, '/api/auth/login', {
      email: 'x@teste.local',
      senha: 'segredo-que-nao-pode-vazar',
    });
    const t = await owner.db.select().from(tentativasLogin);
    expect(JSON.stringify(t)).not.toContain('segredo-que-nao-pode-vazar');
    const a = await owner.db.select().from(auditoria).where(eq(auditoria.acao, 'login_falha'));
    expect(a).toHaveLength(1);
  });
});

describe('MFA', () => {
  it('team users without MFA must enrol before getting a session', async () => {
    const u = await criarUsuarioComSenha({ perfis: ['tecnico'], semMfa: true });
    const r1 = await post(app, '/api/auth/login', { email: u.email, senha: SENHA });
    expect(r1.json().etapa).toBe('mfa_cadastro');
    expect(cookiesDe(r1).glpi_sessao).toBeUndefined();
    const segredo: string = r1.json().segredo;

    const r2 = await post(
      app,
      '/api/auth/mfa',
      { codigo: codigoMfaAtual(segredo, u.email) },
      cookiesDe(r1),
    );
    expect(r2.statusCode).toBe(200);
    expect(cookiesDe(r2).glpi_sessao).toBeDefined();
    const [salvo] = await owner.db.select().from(usuarios).where(eq(usuarios.id, u.id));
    expect(salvo?.mfaAtivo).toBe(true);
    expect(salvo?.mfaSegredo).not.toContain(segredo);
  });

  it('enrolled users need a valid code', async () => {
    const u = await criarUsuarioComSenha({ perfis: ['gestor'] });
    const r1 = await post(app, '/api/auth/login', { email: u.email, senha: SENHA });
    expect(r1.json()).toEqual({ etapa: 'mfa' });
    const errado = await post(app, '/api/auth/mfa', { codigo: '000000' }, cookiesDe(r1));
    expect(errado.statusCode).toBe(401);
    const certo = await post(
      app,
      '/api/auth/mfa',
      { codigo: codigoMfaAtual(u.segredo!, u.email) },
      cookiesDe(r1),
    );
    expect(certo.statusCode).toBe(200);
  });

  it('the code step cannot be called without passing the password step', async () => {
    const u = await criarUsuarioComSenha({ perfis: ['gestor'] });
    const r = await post(app, '/api/auth/mfa', { codigo: codigoMfaAtual(u.segredo!, u.email) });
    expect(r.statusCode).toBe(401);
  });

  it('a tampered challenge cookie is rejected', async () => {
    const u = await criarUsuarioComSenha({ perfis: ['gestor'] });
    const r1 = await post(app, '/api/auth/login', { email: u.email, senha: SENHA });
    const c = cookiesDe(r1);
    c.glpi_desafio = c.glpi_desafio!.replace(/.$/, (x) => (x === 'A' ? 'B' : 'A'));
    const r2 = await post(app, '/api/auth/mfa', { codigo: codigoMfaAtual(u.segredo!, u.email) }, c);
    expect(r2.statusCode).toBe(401);
  });

  it('wrong codes count towards the lockout', async () => {
    const u = await criarUsuarioComSenha({ perfis: ['gestor'] });
    const r1 = await post(app, '/api/auth/login', { email: u.email, senha: SENHA });
    for (let i = 0; i < config.LOGIN_FALHAS_POR_EMAIL; i++) {
      await post(app, '/api/auth/mfa', { codigo: '000000' }, cookiesDe(r1));
    }
    const r = await post(
      app,
      '/api/auth/mfa',
      { codigo: codigoMfaAtual(u.segredo!, u.email) },
      cookiesDe(r1),
    );
    expect(r.statusCode).toBe(429);
  });
});

describe('session lifecycle', () => {
  it('deactivated user loses access immediately, with a still-valid session (criterion 3)', async () => {
    const { cookies: admin } = await usuarioLogado(app, { perfis: ['admin'] });
    const { usuario, cookies } = await usuarioLogado(app, { perfis: ['tecnico'] });
    expect((await get(app, '/api/auth/sessao', cookies)).statusCode).toBe(200);

    expect((await post(app, `/api/usuarios/${usuario.id}/desativar`, {}, admin)).statusCode).toBe(
      204,
    );

    expect((await get(app, '/api/auth/sessao', cookies)).statusCode).toBe(401);
    const sessoes = await owner.db
      .select()
      .from(sessoesLogin)
      .where(eq(sessoesLogin.usuarioId, usuario.id));
    expect(sessoes.every((s) => s.revogadaEm !== null)).toBe(true);
  });

  it('expires after inactivity', async () => {
    const { usuario, cookies } = await usuarioLogado(app, { perfis: ['tecnico'] });
    const ocioso = new Date(Date.now() - (config.SESSAO_EQUIPE_INATIVIDADE_MIN + 1) * 60_000);
    await owner.db
      .update(sessoesLogin)
      .set({ ultimaAtividadeEm: ocioso })
      .where(eq(sessoesLogin.usuarioId, usuario.id));
    expect((await get(app, '/api/auth/sessao', cookies)).statusCode).toBe(401);
  });

  it('expires at the absolute limit even when active', async () => {
    const { usuario, cookies } = await usuarioLogado(app, { perfis: ['tecnico'] });
    await owner.db
      .update(sessoesLogin)
      .set({ expiraEm: new Date(Date.now() - 1000) })
      .where(eq(sessoesLogin.usuarioId, usuario.id));
    expect((await get(app, '/api/auth/sessao', cookies)).statusCode).toBe(401);
  });

  it('customer sessions last 7 days, team sessions 12 hours', async () => {
    const c = await usuarioCliente();
    const t = await criarUsuarioComSenha({ perfis: ['tecnico'] });
    await entrar(app, c);
    await entrar(app, t);
    const duracao = async (id: string) => {
      const [s] = await owner.db.select().from(sessoesLogin).where(eq(sessoesLogin.usuarioId, id));
      return Math.round((s!.expiraEm.getTime() - s!.criadaEm.getTime()) / 60_000);
    };
    expect(await duracao(c.id)).toBe(config.SESSAO_CLIENTE_ABSOLUTA_MIN);
    expect(await duracao(t.id)).toBe(config.SESSAO_EQUIPE_ABSOLUTA_MIN);
  });

  it('logout revokes the session', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['tecnico'] });
    expect((await post(app, '/api/auth/logout', {}, cookies)).statusCode).toBe(204);
    expect((await get(app, '/api/auth/sessao', cookies)).statusCode).toBe(401);
  });
});

describe('password recovery (criterion 9)', () => {
  it('answers identically for existing and unknown e-mails', async () => {
    const u = await usuarioCliente();
    const existe = await post(app, '/api/auth/recuperar-senha', { email: u.email });
    const naoExiste = await post(app, '/api/auth/recuperar-senha', {
      email: 'nao-existe@teste.local',
    });
    expect(existe.statusCode).toBe(202);
    expect(naoExiste.statusCode).toBe(202);
    expect(existe.json()).toEqual({ mensagem: MSG_RECUPERACAO });
    expect(naoExiste.body).toBe(existe.body);
    await vi.waitFor(() => expect(mailer.para(u.email)).toHaveLength(1));
    expect(mailer.para('nao-existe@teste.local')).toHaveLength(0);
  });

  it('link is single use and ends existing sessions', async () => {
    const { usuario, cookies } = await usuarioLogado(app, { perfis: ['tecnico'] });
    await post(app, '/api/auth/recuperar-senha', { email: usuario.email });
    await vi.waitFor(() => expect(mailer.para(usuario.email)).toHaveLength(1));
    const token = /#token=([\w-]+)/.exec(mailer.para(usuario.email)[0]!.texto)![1]!;

    const nova = 'outra-senha-bem-forte';
    expect((await post(app, '/api/auth/redefinir-senha', { token, senha: nova })).statusCode).toBe(
      204,
    );
    expect((await post(app, '/api/auth/redefinir-senha', { token, senha: nova })).statusCode).toBe(
      400,
    );
    expect((await get(app, '/api/auth/sessao', cookies)).statusCode).toBe(401);
  });

  it('expired link is refused', async () => {
    const u = await usuarioCliente();
    await post(app, '/api/auth/recuperar-senha', { email: u.email });
    await vi.waitFor(() => expect(mailer.para(u.email)).toHaveLength(1));
    const token = /#token=([\w-]+)/.exec(mailer.para(u.email)[0]!.texto)![1]!;
    await owner.db.update(redefinicoesSenha).set({ expiraEm: new Date(Date.now() - 1000) });
    const r = await post(app, '/api/auth/redefinir-senha', { token, senha: 'senha-nova-123456' });
    expect(r.statusCode).toBe(400);
  });
});

describe('new device (criterion 10)', () => {
  it('records the session and e-mails a warning on a new device, not on a known one', async () => {
    const u = await usuarioCliente();
    const primeiro = await entrar(app, u);
    expect(mailer.para(u.email)).toHaveLength(0); // first login ever: no alert

    await entrar(app, u, { glpi_dispositivo: primeiro.glpi_dispositivo! });
    expect(mailer.para(u.email)).toHaveLength(0); // same device

    await entrar(app, u); // no device cookie: new device
    expect(mailer.para(u.email)).toHaveLength(1);
    expect(mailer.para(u.email)[0]!.assunto).toBe('Novo acesso à sua conta');

    const sessoes = await owner.db
      .select()
      .from(sessoesLogin)
      .where(eq(sessoesLogin.usuarioId, u.id));
    expect(sessoes).toHaveLength(3);
    expect(new Set(sessoes.map((s) => s.dispositivo)).size).toBe(2);
    const novo = await owner.db.select().from(auditoria).where(eq(auditoria.acao, 'login_sucesso'));
    expect(
      novo.filter((a) => (a.detalhes as { dispositivo_novo?: boolean }).dispositivo_novo),
    ).toHaveLength(2);
  });
});

describe('secrets never stored or logged in plain text (criterion 7)', () => {
  it('password and session token are absent from database rows and logs', async () => {
    logs.length = 0;
    const u = await usuarioCliente();
    const r = await post(app, '/api/auth/login', { email: u.email, senha: SENHA });
    const token = cookiesDe(r).glpi_sessao!;
    await get(app, '/api/auth/sessao', cookiesDe(r));
    await post(app, '/api/auth/login', { email: u.email, senha: 'senha-errada-que-vaza?' });

    const tudo = logs.join('\n');
    expect(tudo.length).toBeGreaterThan(0);
    expect(tudo).not.toContain(SENHA);
    expect(tudo).not.toContain('senha-errada-que-vaza?');
    expect(tudo).not.toContain(token);

    const [salvo] = await owner.db.select().from(usuarios).where(eq(usuarios.id, u.id));
    const [, algoritmo, , params] = salvo!.senhaHash.split('$');
    expect(algoritmo).toBe('argon2id');
    expect(Object.fromEntries(params!.split(',').map((p) => p.split('=')))).toEqual({
      m: '19456',
      t: '2',
      p: '1',
    });
    expect(salvo!.senhaHash).not.toContain(SENHA);
    const sessoes = await owner.db.select().from(sessoesLogin);
    expect(JSON.stringify(sessoes)).not.toContain(token);
  });
});
