// MANDATORY isolation tests for the stage 2 API (criteria 1, 4 and 8, API level).
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { contratos } from '../src/db/schema.js';
import { maquinas } from '../src/db/schema.js';
import { criarAppTeste, get, post, usuarioLogado } from './helpers/app.js';
import {
  comoApp,
  criarCliente,
  criarMaquina,
  criarSetor,
  encerrarConexoes,
  limparBanco,
  owner,
} from './helpers/db.js';

let app: FastifyInstance;
type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let maquinaA: { id: string };
let maquinaB: { id: string };
let setorB: { id: string };
let contratoB: { id: string };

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
  maquinaA = await criarMaquina(a, {
    nome: 'PC-HOSPITAL',
    anydeskId: '111222333',
    usuarioAtual: 'ana',
  });
  setorB = await criarSetor(b);
  maquinaB = await criarMaquina(b, {
    nome: 'PC-ADVOCACIA',
    anydeskId: '999888777',
    usuarioAtual: 'ana',
  });
  const [ct] = await owner.db
    .insert(contratos)
    .values({ clienteId: b.id, tipo: 'mensal', inicio: '2026-01-01' })
    .returning();
  contratoB = ct!;
});

function patch(url: string, payload: object, cookies: Record<string, string>) {
  return app.inject({
    method: 'PATCH',
    url,
    payload,
    cookies,
    headers: { origin: 'http://localhost:5173' },
  });
}

describe('technician outside the portfolio (criterion 1)', () => {
  it('does not see the customer, its units or its machines, even by id', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['tecnico'], carteira: [a.id] });
    const lista = await get(app, '/api/clientes', cookies);
    expect(lista.json().map((c: { id: string }) => c.id)).toEqual([a.id]);
    for (const url of [
      `/api/clientes/${b.id}`,
      `/api/maquinas/${maquinaB.id}`,
      `/api/maquinas/${maquinaB.id}/historico`,
    ]) {
      const r = await get(app, url, cookies);
      expect(r.statusCode, url).toBe(404);
      expect(r.body).not.toContain('Advocacia');
    }
    const maquinas = await get(app, `/api/maquinas?clienteId=${b.id}`, cookies);
    expect(maquinas.json()).toEqual([]);
  });

  it('cannot change records of another customer through the API', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['tecnico'], carteira: [a.id] });
    const r = await patch(`/api/maquinas/${maquinaB.id}`, { usuarioAtual: 'invasor' }, cookies);
    expect(r.statusCode).toBe(404);
  });

  it('a manager limited by revocation cannot write units, sectors or contracts of hidden customers', async () => {
    const { cookies } = await usuarioLogado(app, {
      perfis: ['gestor'],
      carteira: [a.id],
      individuais: [{ permissao: 'ver_todos_clientes', concedida: false }],
    });
    expect(
      (await post(app, `/api/clientes/${b.id}/unidades`, { nome: 'X' }, cookies)).statusCode,
    ).toBe(404);
    expect((await patch(`/api/setores/${setorB.id}`, { nome: 'X' }, cookies)).statusCode).toBe(404);
    expect(
      (await post(app, `/api/contratos/${contratoB.id}/desativar`, {}, cookies)).statusCode,
    ).toBe(404);
    expect(
      (
        await post(
          app,
          '/api/maquinas',
          { clienteId: b.id, unidadeId: b.unidadeId, nome: 'PC' },
          cookies,
        )
      ).statusCode,
    ).toBe(403);
  });
});

describe('customer user (criterion 4)', () => {
  it('the team machine API is closed to customers: nothing about machines, AnyDesk, tags or history', async () => {
    const { cookies } = await usuarioLogado(app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    for (const url of [
      '/api/maquinas',
      `/api/maquinas/${maquinaA.id}`,
      `/api/maquinas/${maquinaA.id}/historico`,
      `/api/maquinas/${maquinaA.id}/anydesk`,
      `/api/maquinas/${maquinaB.id}`,
    ]) {
      const r = await get(app, url, cookies);
      expect(r.statusCode, url).toBe(404);
      expect(r.body, url).not.toContain('111222333');
    }
  });

  it('in the database, the customer sees only the machines of linked units (RLS)', async () => {
    const vinculado = await usuarioLogado(app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    const visiveis = await comoApp(vinculado.usuario.id, (tx) => tx.select().from(maquinas));
    expect(visiveis.map((m) => m.id)).toEqual([maquinaA.id]);
    // Without linked units, no machine at all.
    const semUnidades = await usuarioLogado(app, { perfis: ['cliente'], clientes: [a.id] });
    expect(await comoApp(semUnidades.usuario.id, (tx) => tx.select().from(maquinas))).toEqual([]);
  });

  it('cannot use the team endpoints', async () => {
    const { cookies } = await usuarioLogado(app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    for (const url of ['/api/clientes', `/api/clientes/${a.id}`, '/api/carteira']) {
      expect((await get(app, url, cookies)).statusCode, url).toBe(404);
    }
    expect(
      (await patch(`/api/maquinas/${maquinaA.id}`, { usuarioAtual: 'x' }, cookies)).statusCode,
    ).toBe(404);
  });
});

describe('global search (criterion 8)', () => {
  it('never returns records outside the portfolio', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['tecnico'], carteira: [a.id] });
    const r = await get(app, '/api/busca?q=PC-', cookies);
    expect(r.json().maquinas.map((m: { id: string }) => m.id)).toEqual([maquinaA.id]);
    const porUsuario = await get(app, '/api/busca?q=ana', cookies);
    expect(porUsuario.json().maquinas.map((m: { id: string }) => m.id)).toEqual([maquinaA.id]);
    const porCliente = await get(app, '/api/busca?q=Advocacia', cookies);
    expect(porCliente.json()).toEqual({ clientes: [], chamados: [], maquinas: [] });
  });

  it('a match by AnyDesk ID is flagged as sensitive and the ID is not returned', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['tecnico'], carteira: [a.id] });
    const r = await get(app, `/api/busca?q=${encodeURIComponent('111 222')}`, cookies);
    expect(r.json().maquinas).toHaveLength(1);
    expect(r.json().maquinas[0]).toMatchObject({ id: maquinaA.id, sensivel: true });
    expect(r.body).not.toContain('111222333');
    // Another customer's AnyDesk ID finds nothing.
    expect((await get(app, '/api/busca?q=999888', cookies)).json().maquinas).toEqual([]);
  });

  it('customer users cannot search by AnyDesk ID', async () => {
    const { cookies } = await usuarioLogado(app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    // The team search is closed to customers altogether (the portal has its own search).
    for (const q of ['111222', 'HOSPITAL', 'PC-']) {
      const r = await get(app, `/api/busca?q=${q}`, cookies);
      expect(r.statusCode, q).toBe(404);
      expect(r.body, q).not.toContain('111222333');
    }
  });
});
