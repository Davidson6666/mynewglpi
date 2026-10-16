// Regression tests for issues found in the end-of-stage security review.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { construirApp } from '../src/app.js';
import { MailerMemoria } from '../src/email/email.js';
import { SENHA, config, criarAppTeste, get, post, usuarioLogado } from './helpers/app.js';
import { app as conexaoApp, encerrarConexoes, limparBanco } from './helpers/db.js';

let app: FastifyInstance;

beforeAll(async () => {
  ({ app } = await criarAppTeste());
});
afterAll(async () => {
  await app.close();
  await encerrarConexoes();
});
beforeEach(limparBanco);

function put(url: string, payload: object, cookies: Record<string, string>) {
  return app.inject({
    method: 'PUT',
    url,
    payload,
    cookies,
    headers: { origin: 'http://localhost:5173' },
  });
}

describe('redefinir acesso', () => {
  it('invalidates the old password, so it cannot be used to enrol a new authenticator', async () => {
    const { cookies: admin } = await usuarioLogado(app, { perfis: ['admin'] });
    const { usuario } = await usuarioLogado(app, { perfis: ['tecnico'] });
    await post(app, `/api/usuarios/${usuario.id}/redefinir-acesso`, {}, admin);
    const r = await post(app, '/api/auth/login', { email: usuario.email, senha: SENHA });
    expect(r.statusCode).toBe(401);
  });
});

describe('own access', () => {
  it('an admin cannot change their own profiles, permissions or reset their own access', async () => {
    const { usuario, cookies } = await usuarioLogado(app, { perfis: ['admin'] });
    await usuarioLogado(app, { perfis: ['admin'] }); // a second admin exists
    const perfis = await put(`/api/usuarios/${usuario.id}/perfis`, { perfis: ['gestor'] }, cookies);
    const permissoes = await put(
      `/api/usuarios/${usuario.id}/permissoes`,
      { individuais: [{ permissao: 'gerenciar_usuarios', concedida: false }] },
      cookies,
    );
    const redefinir = await post(app, `/api/usuarios/${usuario.id}/redefinir-acesso`, {}, cookies);
    for (const r of [perfis, permissoes, redefinir]) {
      expect(r.statusCode).toBe(400);
      expect(r.json().mensagem).toMatch(/próprio acesso/);
    }
    expect((await get(app, '/api/usuarios', cookies)).statusCode).toBe(200);
  });
});

describe('public token endpoints', () => {
  it('reject unknown tokens before hashing the password', async () => {
    const token = 'x'.repeat(43);
    const convite = await post(app, '/api/convites/aceitar', {
      token,
      nome: 'Fulano',
      senha: 'senha-qualquer-123',
    });
    const senha = await post(app, '/api/auth/redefinir-senha', {
      token,
      senha: 'senha-qualquer-123',
    });
    expect(convite.statusCode).toBe(400);
    expect(senha.statusCode).toBe(400);
  });
});

describe('request rate limit', () => {
  it('limits public endpoints per IP with a pt-BR message, without affecting sessions', async () => {
    const limitado = await construirApp({
      config: { ...config, LIMITE_PUBLICO_POR_MIN: 3 },
      db: conexaoApp.db,
      mailer: new MailerMemoria(),
    });
    const corpo = { email: 'alguem@teste.local' };
    for (let i = 0; i < 3; i++) {
      expect((await post(limitado, '/api/auth/recuperar-senha', corpo)).statusCode).toBe(202);
    }
    const bloqueado = await post(limitado, '/api/auth/recuperar-senha', corpo);
    expect(bloqueado.statusCode).toBe(429);
    expect(bloqueado.json()).toEqual({
      mensagem: 'Muitas solicitações em pouco tempo. Aguarde um minuto e tente de novo.',
    });
    await limitado.close();
  });
});
