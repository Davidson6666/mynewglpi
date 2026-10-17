// MANDATORY isolation tests at the API level (criterion 2). Run with `pnpm test:isolamento`.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { criarAppTeste, get, post, usuarioLogado } from './helpers/app.js';
import { criarCliente, criarUsuario, encerrarConexoes, limparBanco } from './helpers/db.js';

let app: FastifyInstance;
let a: Awaited<ReturnType<typeof criarCliente>>;
let b: Awaited<ReturnType<typeof criarCliente>>;

beforeAll(async () => {
  ({ app } = await criarAppTeste());
});
afterAll(async () => {
  await app.close();
  await encerrarConexoes();
});
beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
});

describe('customer user', () => {
  it('session only lists its own customer', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['cliente'], clientes: [a.id] });
    const r = await get(app, '/api/auth/sessao', cookies);
    expect(r.json().clientes).toEqual([{ id: a.id, nome: 'Hospital A' }]);
  });

  it('cannot reach another customer by a valid id', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['cliente'], clientes: [a.id] });
    for (const url of [`/api/clientes/${b.id}`, '/api/clientes', `/api/clientes/${a.id}`]) {
      const r = await get(app, url, cookies);
      expect(r.statusCode, url).toBe(404);
      expect(r.body).not.toContain('Advocacia B');
    }
  });

  it('cannot list users or read another customer user by id', async () => {
    const outro = await criarUsuario({ perfis: ['cliente'], clientes: [b.id] });
    const { cookies } = await usuarioLogado(app, { perfis: ['cliente'], clientes: [a.id] });
    expect((await get(app, '/api/usuarios', cookies)).statusCode).toBe(404);
    expect((await get(app, `/api/usuarios/${outro.id}`, cookies)).statusCode).toBe(404);
  });
});

describe('technician portfolio', () => {
  it('lists only portfolio customers and gets 404 for others', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['tecnico'], carteira: [a.id] });
    const lista = await get(app, '/api/clientes', cookies);
    expect(lista.json().map((c: { id: string; nome: string }) => [c.id, c.nome])).toEqual([
      [a.id, 'Hospital A'],
    ]);
    expect((await get(app, `/api/clientes/${a.id}`, cookies)).statusCode).toBe(200);
    const outro = await get(app, `/api/clientes/${b.id}`, cookies);
    expect(outro.statusCode).toBe(404);
    expect(outro.body).not.toContain('Advocacia B');
  });

  it('tecnico_amplo sees every customer', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['tecnico_amplo'] });
    expect((await get(app, '/api/clientes', cookies)).json()).toHaveLength(2);
  });
});

describe('user management respects customer visibility', () => {
  it('a manager limited to a portfolio cannot see or invite users of other customers', async () => {
    const usuarioB = await criarUsuario({ perfis: ['cliente'], clientes: [b.id] });
    const usuarioA = await criarUsuario({ perfis: ['cliente'], clientes: [a.id] });
    const { cookies } = await usuarioLogado(app, {
      perfis: ['tecnico'],
      carteira: [a.id],
      individuais: [
        { permissao: 'gerenciar_usuarios', concedida: true },
        { permissao: 'convidar_usuarios', concedida: true },
      ],
    });

    const lista = await get(app, '/api/usuarios', cookies);
    const ids = lista.json().map((u: { id: string }) => u.id);
    expect(ids).toContain(usuarioA.id);
    expect(ids).not.toContain(usuarioB.id);
    expect((await get(app, `/api/usuarios/${usuarioB.id}`, cookies)).statusCode).toBe(404);
    expect(
      (await post(app, `/api/usuarios/${usuarioB.id}/desativar`, {}, cookies)).statusCode,
    ).toBe(404);

    const convite = await post(
      app,
      '/api/convites',
      { email: 'x@teste.local', perfil: 'cliente', clienteId: b.id },
      cookies,
    );
    expect(convite.statusCode).toBe(404);
    const permitido = await post(
      app,
      '/api/convites',
      { email: 'y@teste.local', perfil: 'cliente', clienteId: a.id },
      cookies,
    );
    expect(permitido.statusCode).toBe(201);
  });

  it('pending invitations of invisible customers are not listed', async () => {
    const { cookies: admin } = await usuarioLogado(app, { perfis: ['admin'] });
    await post(
      app,
      '/api/convites',
      { email: 'b@teste.local', perfil: 'cliente', clienteId: b.id },
      admin,
    );
    const { cookies } = await usuarioLogado(app, {
      perfis: ['tecnico'],
      carteira: [a.id],
      individuais: [{ permissao: 'convidar_usuarios', concedida: true }],
    });
    expect((await get(app, '/api/convites', cookies)).json()).toEqual([]);
  });
});
