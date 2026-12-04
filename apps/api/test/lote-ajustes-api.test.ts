// The API of the tweak packages and batches (2026-12-04, plan Task 5): the manager saves packages and launches batches; the confirmation
// phrase counts the machines that ENTER; the batch keeps its own copy of the tweaks; cancel and redo return the new state.
import { AJUSTES_SEM_DESFAZER, fraseDoLote, type LoteDeAjustes, type PacoteDeAjustes } from '@glpi/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { criarAppTeste, get, ORIGEM, post, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import { criarCliente, encerrarConexoes, limparBanco, owner } from './helpers/db.js';
import { maquinaPronta } from './helpers/lote.js';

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
let gestor: Cookies;

const enviar = (method: 'PUT' | 'DELETE', url: string, payload: object | undefined, cookies: Cookies) =>
  t.app.inject({ method, url, payload, cookies, headers: { origin: ORIGEM } });
const criarPacote = (corpo: object, c = gestor) => post(t.app, '/api/pacotes-ajustes', corpo, c);
const lancar = (corpo: object, c = gestor) => post(t.app, '/api/lotes-ajustes', corpo, c);
const lote = (r: { json: <T>() => T }) => r.json<LoteDeAjustes>();

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
});

describe('packages', () => {
  it('creates, lists, edits and deletes a package, keeping the order', async () => {
    const r = await criarPacote({ nome: 'Padrão hospital', clienteId: a.id, ajustes: ['tema_escuro', 'indexacao_desligar'] });
    expect(r.statusCode, r.body).toBe(201);
    const p = r.json<PacoteDeAjustes>();
    expect(p).toMatchObject({ nome: 'Padrão hospital', clienteId: a.id, clienteNome: 'Hospital A', ajustes: ['tema_escuro', 'indexacao_desligar'] });

    expect((await get(t.app, '/api/pacotes-ajustes', gestor)).json<PacoteDeAjustes[]>().map((x) => x.id)).toEqual([p.id]);

    const e = await enviar('PUT', `/api/pacotes-ajustes/${p.id}`, { nome: 'Novo nome', clienteId: null, ajustes: ['indexacao_desligar', 'tema_escuro'] }, gestor);
    expect(e.statusCode, e.body).toBe(200);
    expect(e.json<PacoteDeAjustes>()).toMatchObject({ nome: 'Novo nome', clienteId: null, ajustes: ['indexacao_desligar', 'tema_escuro'] });

    expect((await enviar('DELETE', `/api/pacotes-ajustes/${p.id}`, undefined, gestor)).statusCode).toBe(204);
    expect((await get(t.app, '/api/pacotes-ajustes', gestor)).json<PacoteDeAjustes[]>()).toEqual([]);
  });

  it('refuses a tweak outside the catalog, an empty list and a package that does not exist', async () => {
    expect((await criarPacote({ nome: 'x', clienteId: null, ajustes: ['nao_existe'] })).statusCode).toBe(400);
    expect((await criarPacote({ nome: 'x', clienteId: null, ajustes: [] })).statusCode).toBe(400);
    const sumido = '00000000-0000-4000-8000-000000000001';
    expect((await enviar('PUT', `/api/pacotes-ajustes/${sumido}`, { nome: 'x', clienteId: null, ajustes: ['tema_escuro'] }, gestor)).statusCode).toBe(404);
    expect((await enviar('DELETE', `/api/pacotes-ajustes/${sumido}`, undefined, gestor)).statusCode).toBe(404);
  });
});

describe('launching a batch', () => {
  it('launches with a package and shows the progress by machine', async () => {
    const m1 = await maquinaPronta(a);
    const off = await maquinaPronta(a, { semSinalHa: 40 });
    const p = (await criarPacote({ nome: 'P', clienteId: null, ajustes: ['tema_escuro', 'indexacao_desligar'] })).json<PacoteDeAjustes>();
    const r = await lancar({ clienteId: a.id, maquinaIds: [m1.id, off.id], acao: 'aplicar', pacoteId: p.id });
    expect(r.statusCode, r.body).toBe(201);
    const l = lote(r);
    expect(l).toMatchObject({ clienteNome: 'Hospital A', acao: 'aplicar', ajustes: ['tema_escuro', 'indexacao_desligar'], estado: 'na_fila' });
    expect(l.contagens).toMatchObject({ na_fila: 1, pulada: 1 });
    const porNome = new Map(l.maquinas!.map((m) => [m.maquinaId, m]));
    expect(porNome.get(m1.id)).toMatchObject({ maquinaNome: m1.nome, estado: 'na_fila' });
    expect(porNome.get(off.id)).toMatchObject({ estado: 'pulada', motivoPulo: 'offline' });

    const lista = (await get(t.app, '/api/lotes-ajustes', gestor)).json<LoteDeAjustes[]>();
    expect(lista.map((x) => x.id)).toEqual([l.id]);
    expect(lista[0]!.maquinas).toBeUndefined();
    const detalhe = (await get(t.app, `/api/lotes-ajustes/${l.id}`, gestor)).json<LoteDeAjustes>();
    expect(detalhe.maquinas).toHaveLength(2);
  });

  it('keeps its own copy when the package is edited or deleted afterwards', async () => {
    const m1 = await maquinaPronta(a);
    const p = (await criarPacote({ nome: 'P', clienteId: null, ajustes: ['tema_escuro'] })).json<PacoteDeAjustes>();
    const l = lote(await lancar({ clienteId: a.id, maquinaIds: [m1.id], acao: 'aplicar', pacoteId: p.id }));
    await enviar('PUT', `/api/pacotes-ajustes/${p.id}`, { nome: 'P', clienteId: null, ajustes: ['indexacao_desligar'] }, gestor);
    await enviar('DELETE', `/api/pacotes-ajustes/${p.id}`, undefined, gestor);
    const depois = (await get(t.app, `/api/lotes-ajustes/${l.id}`, gestor)).json<LoteDeAjustes>();
    expect(depois.ajustes).toEqual(['tema_escuro']);
  });

  it('asks for the phrase when a tweak cannot be undone, and creates nothing without it', async () => {
    const m1 = await maquinaPronta(a);
    const corpo = { clienteId: a.id, maquinaIds: [m1.id], acao: 'aplicar', ajustes: [AJUSTES_SEM_DESFAZER[0]] };
    const sem = await lancar(corpo);
    expect(sem.statusCode).toBe(422);
    expect(sem.json<{ mensagem: string }>().mensagem).toContain('frase');
    const errada = await lancar({ ...corpo, frase: 'sim quero aplicar em 2 máquinas' });
    expect(errada.statusCode).toBe(422);
    expect((await owner.db.execute(sql`select 1 from lotes_de_ajustes`)).rows).toHaveLength(0);
    expect((await owner.db.execute(sql`select 1 from lote_ajustes_maquinas`)).rows).toHaveLength(0);
    const certa = await lancar({ ...corpo, frase: fraseDoLote(1).toUpperCase() });
    expect(certa.statusCode, certa.body).toBe(201);
  });

  it('counts in the phrase only the machines that enter', async () => {
    const m1 = await maquinaPronta(a);
    const off = await maquinaPronta(a, { semSinalHa: 40 });
    const corpo = { clienteId: a.id, maquinaIds: [m1.id, off.id], acao: 'aplicar', ajustes: [AJUSTES_SEM_DESFAZER[0]] };
    expect((await lancar({ ...corpo, frase: fraseDoLote(2) })).statusCode).toBe(422);
    expect((await lancar({ ...corpo, frase: fraseDoLote(1) })).statusCode).toBe(201);
  });

  it('previews who enters and who is skipped without creating anything', async () => {
    const m1 = await maquinaPronta(a);
    const off = await maquinaPronta(a, { semSinalHa: 40 });
    const r = await post(t.app, '/api/lotes-ajustes/previa', { clienteId: a.id, maquinaIds: [m1.id, off.id] }, gestor);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json<{ entram: number; puladas: { maquinaId: string; motivo: string }[] }>()).toEqual({
      entram: 1,
      puladas: [{ maquinaId: off.id, motivo: 'offline' }],
    });
    expect((await owner.db.execute(sql`select 1 from lotes_de_ajustes`)).rows).toHaveLength(0);
  });

  it('refuses 0 and 101 machines, a repeated tweak, a tweak outside the catalog, a package with loose tweaks, or neither', async () => {
    const m1 = await maquinaPronta(a);
    const base = { clienteId: a.id, maquinaIds: [m1.id], acao: 'aplicar', ajustes: ['tema_escuro'] };
    const ids = Array.from({ length: 101 }, (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`);
    for (const ruim of [
      { ...base, maquinaIds: [] },
      { ...base, maquinaIds: ids },
      { ...base, ajustes: ['tema_escuro', 'tema_escuro'] },
      { ...base, ajustes: ['nao_existe'] },
      { ...base, pacoteId: '00000000-0000-4000-8000-000000000001' },
      { clienteId: a.id, maquinaIds: [m1.id], acao: 'aplicar' },
    ]) {
      expect((await lancar(ruim)).statusCode).toBe(400);
    }
  });

  it('answers 404 for a package that does not exist', async () => {
    const m1 = await maquinaPronta(a);
    const r = await lancar({ clienteId: a.id, maquinaIds: [m1.id], acao: 'aplicar', pacoteId: '00000000-0000-4000-8000-000000000001' });
    expect(r.statusCode).toBe(404);
  });
});

describe('cancel and redo', () => {
  it('cancels a batch and redoes only the skipped machines', async () => {
    const m1 = await maquinaPronta(a);
    const off = await maquinaPronta(a, { semSinalHa: 40 });
    const l = lote(await lancar({ clienteId: a.id, maquinaIds: [m1.id, off.id], acao: 'aplicar', ajustes: ['tema_escuro'] }));
    const c = await post(t.app, `/api/lotes-ajustes/${l.id}/cancelar`, {}, gestor);
    expect(c.statusCode, c.body).toBe(200);
    expect(c.json<LoteDeAjustes>()).toMatchObject({ estado: 'cancelado', contagens: { cancelada: 1, pulada: 1 } });
    expect((await post(t.app, `/api/lotes-ajustes/${l.id}/cancelar`, {}, gestor)).statusCode).toBe(409);

    await owner.db.execute(sql`update maquinas set ultimo_contato_em = now() where id = ${off.id}::uuid`);
    const r = await post(t.app, `/api/lotes-ajustes/${l.id}/refazer`, {}, gestor);
    expect(r.statusCode, r.body).toBe(201);
    const novo = lote(r);
    expect(novo.id).not.toBe(l.id);
    expect(novo.maquinas!.map((m) => m.maquinaId)).toEqual([off.id]);
    expect(novo.maquinas![0]!.estado).toBe('na_fila');
  });

  it('answers 409 when there is nothing to redo', async () => {
    const m1 = await maquinaPronta(a);
    const l = lote(await lancar({ clienteId: a.id, maquinaIds: [m1.id], acao: 'aplicar', ajustes: ['tema_escuro'] }));
    expect((await post(t.app, `/api/lotes-ajustes/${l.id}/refazer`, {}, gestor)).statusCode).toBe(409);
  });

  it('shows a machine that is already in a batch as skipped', async () => {
    const m1 = await maquinaPronta(a);
    await lancar({ clienteId: a.id, maquinaIds: [m1.id], acao: 'aplicar', ajustes: ['tema_escuro'] });
    const segundo = lote(await lancar({ clienteId: a.id, maquinaIds: [m1.id], acao: 'aplicar', ajustes: ['tema_escuro'] }));
    expect(segundo.maquinas![0]).toMatchObject({ estado: 'pulada', motivoPulo: 'ja_em_lote' });
  });
});
