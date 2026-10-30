// Deactivating many machines at once (2026-10-30): the same rules as deactivating one (permission to register machines, only customers the
// person sees, one line in the audit for each), one machine at a time in its own transaction, so a refusal never stops the others.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  criarAppTeste,
  ORIGEM,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
type Maquina = Awaited<ReturnType<typeof criarMaquina>>;
let cliente: Cliente;
let maquinas: Maquina[];
let gestor: Cookies;

const desativar = (cookies: Cookies, corpo: object) =>
  t.app.inject({
    method: 'POST',
    url: '/api/maquinas/desativar-lote',
    payload: corpo,
    cookies,
    headers: { origin: ORIGEM },
  });
const ativa = async (id: string) =>
  (await owner.pool.query('select ativo from maquinas where id = $1', [id])).rows[0]?.ativo;
const auditorias = async () =>
  (await owner.pool.query("select * from auditoria where acao = 'maquina_desativada'")).rows;

interface Item {
  maquinaId: string;
  ok: boolean;
  motivo?: string;
  texto?: string;
}

beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  maquinas = [];
  for (const nome of ['PC-1', 'PC-2', 'PC-3']) maquinas.push(await criarMaquina(cliente, { nome }));
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
});

describe('desativar em lote', () => {
  it('desativa só as máquinas marcadas e grava uma linha na auditoria para cada uma', async () => {
    const r = await desativar(gestor, { maquinaIds: [maquinas[0]!.id, maquinas[1]!.id] });
    expect(r.statusCode, r.body).toBe(200);
    const { itens } = r.json<{ itens: Item[] }>();
    expect(itens.map((i) => i.ok)).toEqual([true, true]);
    expect(await ativa(maquinas[0]!.id)).toBe(false);
    expect(await ativa(maquinas[1]!.id)).toBe(false);
    expect(await ativa(maquinas[2]!.id)).toBe(true);
    const aud = await auditorias();
    expect(aud).toHaveLength(2);
    expect(aud.every((a) => a.cliente_id === cliente.id)).toBe(true);
  });

  it('uma máquina que já estava desativada ou que não existe é relatada e não derruba as outras', async () => {
    await owner.pool.query('update maquinas set ativo = false where id = $1', [maquinas[0]!.id]);
    const inexistente = randomUUID();
    const r = await desativar(gestor, {
      maquinaIds: [maquinas[0]!.id, inexistente, maquinas[1]!.id],
    });
    expect(r.statusCode, r.body).toBe(200);
    const { itens } = r.json<{ itens: Item[] }>();
    expect(itens.map((i) => i.ok)).toEqual([false, false, true]);
    expect(itens[0]?.motivo).toBe('ja_desativada');
    expect(itens[1]?.motivo).toBe('nao_encontrada');
    expect(itens[0]?.texto).toMatch(/[a-z]/i);
    expect(await ativa(maquinas[1]!.id)).toBe(false);
    expect(await auditorias()).toHaveLength(1);
  });

  it('quem não pode cadastrar máquinas não desativa, nem em lote', async () => {
    const tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [cliente.id] }))
      .cookies;
    const r = await desativar(tecnico, { maquinaIds: [maquinas[0]!.id] });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect(await ativa(maquinas[0]!.id)).toBe(true);
    expect(await auditorias()).toHaveLength(0);
  });

  it('o cliente do portal não desativa nada', async () => {
    const portal = (
      await usuarioLogado(t.app, { perfis: ['cliente'], tipo: 'cliente', clientes: [cliente.id] })
    ).cookies;
    const r = await desativar(portal, { maquinaIds: [maquinas[0]!.id] });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect(await ativa(maquinas[0]!.id)).toBe(true);
  });

  it('máquina de um cliente fora da carteira de quem pede não é desativada', async () => {
    const outro = await criarCliente('Hospital B');
    const mOutro = await criarMaquina(outro, { nome: 'PC-B' });
    const tecnicoAmplo = (
      await usuarioLogado(t.app, {
        perfis: ['tecnico'],
        carteira: [cliente.id],
        individuais: [{ permissao: 'cadastrar_maquinas', concedida: true }],
      })
    ).cookies;
    const r = await desativar(tecnicoAmplo, { maquinaIds: [mOutro.id, maquinas[0]!.id] });
    expect(r.statusCode, r.body).toBe(200);
    const { itens } = r.json<{ itens: Item[] }>();
    expect(itens[0]).toMatchObject({ ok: false, motivo: 'nao_encontrada' });
    expect(itens[1]?.ok).toBe(true);
    expect(await ativa(mOutro.id)).toBe(true);
  });

  it('lista vazia, repetida, grande demais ou com texto que não é id é recusada (400)', async () => {
    const id = maquinas[0]!.id;
    for (const corpo of [
      { maquinaIds: [] },
      { maquinaIds: [id, id] },
      { maquinaIds: Array.from({ length: 101 }, () => randomUUID()) },
      { maquinaIds: ['nao-e-uuid'] },
      { maquinaIds: [id], extra: true },
      {},
    ]) {
      expect((await desativar(gestor, corpo)).statusCode).toBe(400);
    }
    expect(await ativa(id)).toBe(true);
  });
});
