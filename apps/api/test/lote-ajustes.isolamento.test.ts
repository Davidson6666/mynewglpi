// Isolation of the tweak packages and batches (2026-12-04): a customer user never reaches any route; a technician only reads (and only the
// customers of the portfolio); a technician that was GIVEN the permission still cannot launch on a customer outside the portfolio; and a
// machine of one customer never enters the batch of another.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { LoteDeAjustes } from '@glpi/shared';
import { criarAppTeste, get, ORIGEM, post, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import { criarCliente, encerrarConexoes, limparBanco, owner } from './helpers/db.js';
import { lancarLote, maquinaPronta } from './helpers/lote.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste({ config: { LIMITE_PUBLICO_POR_MIN: 5000, LIMITE_AGENTE_POR_MIN: 5000 } });
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let gestorId: string;
let gestor: Cookies;

const enviar = (method: 'PUT' | 'DELETE', url: string, payload: object | undefined, cookies: Cookies) =>
  t.app.inject({ method, url, payload, cookies, headers: { origin: ORIGEM } });
const corpoDe = (clienteId: string, maquinaIds: string[]) => ({ clienteId, maquinaIds, acao: 'aplicar', ajustes: ['tema_escuro'] });

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Escritório B');
  const g = await usuarioLogado(t.app, { perfis: ['gestor'] });
  gestor = g.cookies;
  gestorId = g.usuario.id;
});

describe('the routes', () => {
  it('answers 401 without login', async () => {
    expect((await get(t.app, '/api/lotes-ajustes')).statusCode).toBe(401);
    expect((await get(t.app, '/api/pacotes-ajustes')).statusCode).toBe(401);
    expect((await post(t.app, '/api/lotes-ajustes', corpoDe(a.id, []))).statusCode).toBe(401);
  });

  it('hides every route from a customer user (404, as for an unknown route)', async () => {
    const cliente = (await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [a.id], unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }] })).cookies;
    const m = await maquinaPronta(a);
    const id = '00000000-0000-4000-8000-000000000001';
    expect((await get(t.app, '/api/lotes-ajustes', cliente)).statusCode).toBe(404);
    expect((await get(t.app, '/api/pacotes-ajustes', cliente)).statusCode).toBe(404);
    expect((await post(t.app, '/api/lotes-ajustes', corpoDe(a.id, [m.id]), cliente)).statusCode).toBe(404);
    expect((await post(t.app, `/api/lotes-ajustes/${id}/cancelar`, {}, cliente)).statusCode).toBe(404);
    expect((await enviar('DELETE', `/api/pacotes-ajustes/${id}`, undefined, cliente)).statusCode).toBe(404);
  });

  it('lets a technician read but never write', async () => {
    const tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
    const m = await maquinaPronta(a);
    const id = '00000000-0000-4000-8000-000000000001';
    expect((await get(t.app, '/api/lotes-ajustes', tecnico)).statusCode).toBe(200);
    expect((await get(t.app, '/api/pacotes-ajustes', tecnico)).statusCode).toBe(200);
    expect((await post(t.app, '/api/lotes-ajustes', corpoDe(a.id, [m.id]), tecnico)).statusCode).toBe(403);
    expect((await post(t.app, '/api/lotes-ajustes/previa', { clienteId: a.id, maquinaIds: [m.id] }, tecnico)).statusCode).toBe(403);
    expect((await post(t.app, '/api/pacotes-ajustes', { nome: 'x', clienteId: null, ajustes: ['tema_escuro'] }, tecnico)).statusCode).toBe(403);
    expect((await enviar('PUT', `/api/pacotes-ajustes/${id}`, { nome: 'x', clienteId: null, ajustes: ['tema_escuro'] }, tecnico)).statusCode).toBe(403);
    expect((await enviar('DELETE', `/api/pacotes-ajustes/${id}`, undefined, tecnico)).statusCode).toBe(403);
    expect((await post(t.app, `/api/lotes-ajustes/${id}/cancelar`, {}, tecnico)).statusCode).toBe(403);
    expect((await post(t.app, `/api/lotes-ajustes/${id}/refazer`, {}, tecnico)).statusCode).toBe(403);
  });
});

describe('the portfolio', () => {
  it('shows a technician only the batches and packages of the customers of the portfolio', async () => {
    const tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
    const ma = await maquinaPronta(a);
    const mb = await maquinaPronta(b);
    const deA = await lancarLote(gestorId, { cliente: a.id, maquinas: [ma.id] });
    const deB = await lancarLote(gestorId, { cliente: b.id, maquinas: [mb.id] });
    await post(t.app, '/api/pacotes-ajustes', { nome: 'De B', clienteId: b.id, ajustes: ['tema_escuro'] }, gestor);
    const lotes = (await get(t.app, '/api/lotes-ajustes', tecnico)).json<LoteDeAjustes[]>().map((x) => x.id);
    expect(lotes).toEqual([deA]);
    expect((await get(t.app, `/api/lotes-ajustes/${deB}`, tecnico)).statusCode).toBe(404);
    expect((await get(t.app, '/api/pacotes-ajustes', tecnico)).json<unknown[]>()).toEqual([]);
  });

  it('does not let a technician that was given the permission launch outside the portfolio', async () => {
    const tecnico = (
      await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id], individuais: [{ permissao: 'aplicar_ajustes', concedida: true }] })
    ).cookies;
    const mb = await maquinaPronta(b);
    const r = await post(t.app, '/api/lotes-ajustes', corpoDe(b.id, [mb.id]), tecnico);
    expect(r.statusCode).toBe(404);
    expect((await owner.db.execute(sql`select 1 from lotes_de_ajustes`)).rows).toHaveLength(0);
  });

  it('never lets a machine of one customer enter the batch of another', async () => {
    const ma = await maquinaPronta(a);
    const mb = await maquinaPronta(b);
    const r = await post(t.app, '/api/lotes-ajustes', corpoDe(a.id, [ma.id, mb.id]), gestor);
    expect(r.statusCode).toBe(404);
    expect((await owner.db.execute(sql`select 1 from lote_ajustes_maquinas`)).rows).toHaveLength(0);
  });
});
