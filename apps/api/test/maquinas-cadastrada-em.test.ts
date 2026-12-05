// The date a machine was registered on the machine list (David, 2026-12-05): the team sorts by "últimas adicionadas". It comes from the
// 'maquina_criada' event the database writes for every new machine. Customers never reach this list (they use /api/portal/maquinas).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { criarAppTeste, get, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco } from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

let gestor: Cookies;
let primeira: { id: string };
let segunda: { id: string };

beforeEach(async () => {
  await limparBanco();
  const a = await criarCliente('Hospital A');
  primeira = await criarMaquina(a, { nome: 'PC-PRIMEIRA' });
  segunda = await criarMaquina(a, { nome: 'PC-SEGUNDA' });
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
});

type Linha = { id: string; cadastradaEm?: string | null };

describe('a data de cadastro na lista de máquinas', () => {
  it('a equipe vê quando cada máquina foi cadastrada, a mais nova depois da mais velha', async () => {
    const l = (await get(t.app, '/api/maquinas', gestor)).json<Linha[]>();
    const p = l.find((m) => m.id === primeira.id)?.cadastradaEm;
    const s = l.find((m) => m.id === segunda.id)?.cadastradaEm;
    expect(p).toBeTruthy();
    expect(s).toBeTruthy();
    expect(new Date(s as string).getTime()).toBeGreaterThanOrEqual(new Date(p as string).getTime());
  });
});
