import { PERFIS, type Perfil } from '@glpi/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { construirApp } from '../src/app.js';
import { auditoria, convites, usuarios } from '../src/db/schema.js';
import type { MailerMemoria } from '../src/email/email.js';
import { SENHA, config, criarAppTeste, get, post, usuarioLogado } from './helpers/app.js';
import {
  app as conexaoApp,
  criarCliente,
  encerrarConexoes,
  limparBanco,
  owner,
} from './helpers/db.js';

let app: FastifyInstance;
let mailer: MailerMemoria;

beforeAll(async () => {
  ({ app, mailer } = await criarAppTeste());
});
afterAll(async () => {
  await app.close();
  await encerrarConexoes();
});
beforeEach(async () => {
  await limparBanco();
  mailer.enviadas = [];
});

const tokenDoEmail = (texto: string) => /#token=([\w-]+)/.exec(texto)![1]!;

function put(url: string, payload: object, cookies: Record<string, string>) {
  return app.inject({
    method: 'PUT',
    url,
    payload,
    cookies,
    headers: { origin: 'http://localhost:5173' },
  });
}

describe('authorization middleware', () => {
  it('without gerenciar_usuarios, creating a user is 403 even through the API (criterion 1)', async () => {
    for (const perfil of ['tecnico', 'tecnico_amplo', 'gestor'] as const) {
      const { cookies } = await usuarioLogado(app, { perfis: [perfil] });
      const r = await post(
        app,
        '/api/usuarios',
        { email: 'novo@teste.local', perfil: 'tecnico', clienteId: null },
        cookies,
      );
      expect(r.statusCode, perfil).toBe(403);
      expect(r.json()).toEqual({ mensagem: 'Você não tem permissão para fazer isso.' });
    }
    const c = await criarCliente();
    const { cookies } = await usuarioLogado(app, { perfis: ['cliente'], clientes: [c.id] });
    const r = await post(
      app,
      '/api/usuarios',
      { email: 'novo@teste.local', perfil: 'cliente', clienteId: c.id },
      cookies,
    );
    // Customers get the answer of an unknown route (docs/etapa-4.md), not a 403.
    expect(r.statusCode).toBe(404);
    expect(await owner.db.select().from(convites)).toEqual([]);
  });

  it('anonymous requests get 401', async () => {
    const r = await post(app, '/api/usuarios', {
      email: 'novo@teste.local',
      perfil: 'tecnico',
      clienteId: null,
    });
    expect(r.statusCode).toBe(401);
  });

  it('admin can create a user (by invitation)', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['admin'] });
    const r = await post(
      app,
      '/api/usuarios',
      { email: 'Novo@Teste.local', perfil: 'tecnico', clienteId: null },
      cookies,
    );
    expect(r.statusCode).toBe(201);
    expect(mailer.para('novo@teste.local')).toHaveLength(1);
  });

  it('individual revocation of gerenciar_usuarios blocks an admin', async () => {
    const { cookies } = await usuarioLogado(app, {
      perfis: ['admin'],
      individuais: [{ permissao: 'gerenciar_usuarios', concedida: false }],
    });
    expect((await get(app, '/api/usuarios', cookies)).statusCode).toBe(403);
  });

  it('every route must declare its access rule (fail closed)', async () => {
    const outro = await construirApp({ config, db: conexaoApp.db, mailer });
    expect(() => outro.get('/api/sem-regra', async () => ({}))).toThrow(/config.acesso/);
    await outro.close();
  });

  it('rejects state-changing requests from another origin', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'a@teste.local', senha: SENHA },
      headers: { origin: 'https://site-malicioso.example' },
    });
    expect(r.statusCode).toBe(403);
  });
});

describe('invitations', () => {
  it('gestor can invite, but not with a profile above its own permissions', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['gestor'] });
    const admin = await post(
      app,
      '/api/convites',
      { email: 'a@teste.local', perfil: 'admin', clienteId: null },
      cookies,
    );
    expect(admin.statusCode).toBe(403);
    const tecnico = await post(
      app,
      '/api/convites',
      { email: 't@teste.local', perfil: 'tecnico', clienteId: null },
      cookies,
    );
    expect(tecnico.statusCode).toBe(201);
  });

  it('tecnico cannot invite', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['tecnico'] });
    const r = await post(
      app,
      '/api/convites',
      { email: 't@teste.local', perfil: 'tecnico', clienteId: null },
      cookies,
    );
    expect(r.statusCode).toBe(403);
  });

  it('customer profile requires a customer, team profiles forbid one', async () => {
    const c = await criarCliente();
    const { cookies } = await usuarioLogado(app, { perfis: ['admin'] });
    const semCliente = await post(
      app,
      '/api/convites',
      { email: 'c@teste.local', perfil: 'cliente', clienteId: null },
      cookies,
    );
    expect(semCliente.statusCode).toBe(400);
    const comCliente = await post(
      app,
      '/api/convites',
      { email: 't@teste.local', perfil: 'tecnico', clienteId: c.id },
      cookies,
    );
    expect(comCliente.statusCode).toBe(400);
  });

  it('accepting creates the account once; a used or expired invitation is refused (criterion 4)', async () => {
    const c = await criarCliente();
    const { cookies } = await usuarioLogado(app, { perfis: ['admin'] });
    await post(
      app,
      '/api/convites',
      { email: 'cliente@teste.local', perfil: 'cliente', clienteId: c.id },
      cookies,
    );
    const token = tokenDoEmail(mailer.para('cliente@teste.local')[0]!.texto);

    const consulta = await post(app, '/api/convites/consultar', { token });
    expect(consulta.json()).toEqual({ email: 'cliente@teste.local' });

    const dados = { token, nome: 'Maria Cliente', senha: 'senha-da-maria-123' };
    expect((await post(app, '/api/convites/aceitar', dados)).statusCode).toBe(201);
    const segunda = await post(app, '/api/convites/aceitar', { ...dados, nome: 'Outra Pessoa' });
    expect(segunda.statusCode).toBe(400);
    expect(segunda.json().mensagem).toMatch(/expirou ou já foi usado/);
    expect((await post(app, '/api/convites/consultar', { token })).statusCode).toBe(400);

    const contas = await owner.db
      .select()
      .from(usuarios)
      .where(eq(usuarios.email, 'cliente@teste.local'));
    expect(contas).toHaveLength(1);
    expect(contas[0]?.nome).toBe('Maria Cliente');
    expect(contas[0]?.tipo).toBe('cliente');

    const login = await post(app, '/api/auth/login', {
      email: 'cliente@teste.local',
      senha: 'senha-da-maria-123',
    });
    expect(login.json().etapa).toBe('concluido');
    expect(login.json().usuario.clientes).toEqual([{ id: c.id, nome: c.razaoSocial }]);
  });

  it('expired invitation is refused (criterion 4)', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['admin'] });
    await post(
      app,
      '/api/convites',
      { email: 'tarde@teste.local', perfil: 'tecnico', clienteId: null },
      cookies,
    );
    const token = tokenDoEmail(mailer.para('tarde@teste.local')[0]!.texto);
    await owner.db.update(convites).set({ expiraEm: new Date(Date.now() - 1000) });
    const r = await post(app, '/api/convites/aceitar', {
      token,
      nome: 'Atrasado',
      senha: 'senha-qualquer-123',
    });
    expect(r.statusCode).toBe(400);
    expect(
      await owner.db.select().from(usuarios).where(eq(usuarios.email, 'tarde@teste.local')),
    ).toEqual([]);
  });

  it('a new invitation for the same e-mail cancels the previous one', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['admin'] });
    const corpo = { email: 'dup@teste.local', perfil: 'tecnico', clienteId: null };
    await post(app, '/api/convites', corpo, cookies);
    await post(app, '/api/convites', corpo, cookies);
    const [antigo, novo] = mailer.para('dup@teste.local').map((m) => tokenDoEmail(m.texto));
    expect((await post(app, '/api/convites/consultar', { token: antigo })).statusCode).toBe(400);
    expect((await post(app, '/api/convites/consultar', { token: novo })).statusCode).toBe(200);
  });

  it('weak password is refused with a clear message', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['admin'] });
    await post(
      app,
      '/api/convites',
      { email: 'fraca@teste.local', perfil: 'tecnico', clienteId: null },
      cookies,
    );
    const token = tokenDoEmail(mailer.para('fraca@teste.local')[0]!.texto);
    const r = await post(app, '/api/convites/aceitar', { token, nome: 'Fulano', senha: '123' });
    expect(r.statusCode).toBe(400);
    expect(r.json().campos.senha).toBe('A senha precisa ter pelo menos 10 caracteres.');
  });
});

describe('user management', () => {
  it('permission change is audited with permission codes only', async () => {
    const { cookies, usuario: admin } = await usuarioLogado(app, { perfis: ['admin'] });
    const { usuario } = await usuarioLogado(app, { perfis: ['tecnico'] });
    const r = await put(
      `/api/usuarios/${usuario.id}/permissoes`,
      {
        individuais: [
          { permissao: 'conectar_remoto', concedida: false },
          { permissao: 'ver_relatorios', concedida: true },
        ],
      },
      cookies,
    );
    expect(r.statusCode).toBe(204);

    const detalhe = await get(app, `/api/usuarios/${usuario.id}`, cookies);
    expect(detalhe.json().efetivas).toContain('ver_relatorios');
    expect(detalhe.json().efetivas).not.toContain('conectar_remoto');

    const [registro] = await owner.db
      .select()
      .from(auditoria)
      .where(eq(auditoria.acao, 'permissoes_alteradas'));
    expect(registro?.usuarioId).toBe(admin.id);
    expect(registro?.entidadeId).toBe(usuario.id);
    expect(Object.keys(registro?.detalhes as object).sort()).toEqual([
      'permissoes_antes',
      'permissoes_depois',
    ]);
  });

  it('profile change is audited and takes effect on the next request', async () => {
    const { cookies: admin } = await usuarioLogado(app, { perfis: ['admin'] });
    const { usuario, cookies } = await usuarioLogado(app, { perfis: ['tecnico'] });
    expect((await get(app, '/api/clientes', cookies)).statusCode).toBe(200);
    expect(
      (await put(`/api/usuarios/${usuario.id}/perfis`, { perfis: ['gestor'] }, admin)).statusCode,
    ).toBe(204);
    const sessao = await get(app, '/api/auth/sessao', cookies);
    expect(sessao.json().perfis).toEqual(['gestor']);
    const [registro] = await owner.db
      .select()
      .from(auditoria)
      .where(eq(auditoria.acao, 'perfis_alterados'));
    expect(registro?.detalhes).toEqual({ perfis_antes: ['tecnico'], perfis_depois: ['gestor'] });
  });

  it('customer users can only have the customer profile', async () => {
    const c = await criarCliente();
    const { cookies: admin } = await usuarioLogado(app, { perfis: ['admin'] });
    const { usuario } = await usuarioLogado(app, { perfis: ['cliente'], clientes: [c.id] });
    const r = await put(`/api/usuarios/${usuario.id}/perfis`, { perfis: ['admin'] }, admin);
    expect(r.statusCode).toBe(400);
  });

  it('the last active admin cannot be deactivated or demoted; nobody deactivates themselves', async () => {
    const { usuario: admin, cookies } = await usuarioLogado(app, { perfis: ['admin'] });
    expect((await post(app, `/api/usuarios/${admin.id}/desativar`, {}, cookies)).statusCode).toBe(
      400,
    );
    expect(
      (await put(`/api/usuarios/${admin.id}/perfis`, { perfis: ['gestor'] }, cookies)).statusCode,
    ).toBe(400);
  });

  it('redefinir acesso ends sessions, clears MFA and sends a password link', async () => {
    const { cookies: admin } = await usuarioLogado(app, { perfis: ['admin'] });
    const { usuario, cookies } = await usuarioLogado(app, { perfis: ['tecnico'] });
    expect(
      (await post(app, `/api/usuarios/${usuario.id}/redefinir-acesso`, {}, admin)).statusCode,
    ).toBe(204);
    expect((await get(app, '/api/auth/sessao', cookies)).statusCode).toBe(401);
    const [u] = await owner.db.select().from(usuarios).where(eq(usuarios.id, usuario.id));
    expect(u?.mfaAtivo).toBe(false);
    expect(u?.mfaSegredo).toBeNull();
    expect(mailer.para(usuario.email)).toHaveLength(1);
  });

  it('deactivation and reactivation are audited', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['admin'] });
    const { usuario } = await usuarioLogado(app, { perfis: ['tecnico'] });
    await post(app, `/api/usuarios/${usuario.id}/desativar`, {}, cookies);
    await post(app, `/api/usuarios/${usuario.id}/reativar`, {}, cookies);
    const acoes = (await owner.db.select().from(auditoria)).map((a) => a.acao);
    expect(acoes).toContain('usuario_desativado');
    expect(acoes).toContain('usuario_reativado');
  });
});

describe('home view per profile through the API (criterion 12)', () => {
  const esperado: Record<Perfil, { inicial: string; visoes: string[] }> = {
    admin: { inicial: 'usuarios', visoes: ['usuarios', 'painel', 'fila'] },
    gestor: { inicial: 'painel', visoes: ['painel', 'fila'] },
    tecnico: { inicial: 'fila', visoes: ['fila'] },
    tecnico_amplo: { inicial: 'fila', visoes: ['fila'] },
    cliente: { inicial: 'meus_chamados', visoes: ['meus_chamados'] },
  };

  for (const perfil of PERFIS) {
    it(perfil, async () => {
      const c = await criarCliente();
      const { cookies } = await usuarioLogado(app, {
        perfis: [perfil],
        clientes: perfil === 'cliente' ? [c.id] : [],
      });
      const r = await get(app, '/api/auth/sessao', cookies);
      expect(r.json().visaoInicial).toBe(esperado[perfil].inicial);
      expect(r.json().visoes).toEqual(esperado[perfil].visoes);
    });
  }
});
