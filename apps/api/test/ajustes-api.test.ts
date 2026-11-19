// The Windows tweaks in the API (2026-11-19; docs/superpowers/plans/2026-11-19-ajustes-do-windows-fase-1.md, Task 7): the state list of a
// machine for the team, never for the customer portal, never of a machine out of the portfolio; tweaks are never asked in a batch.
import { AJUSTES_FASE_1 } from '@glpi/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { criarAppTeste, get, ORIGEM, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

let cliente: Awaited<ReturnType<typeof criarCliente>>;
let maquina: Awaited<ReturnType<typeof criarMaquina>>;
let gestor: Cookies;

beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  maquina = await criarMaquina(cliente, { nome: 'VENDAS' });
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
});

interface Linha {
  id: string;
  estado: string;
  atualizadoEm: string | null;
}

describe('GET /api/maquinas/:id/ajustes', () => {
  it('lista todos os ajustes do catálogo; sem leitura, "desconhecido"', async () => {
    await owner.pool.query(
      "insert into ajustes_da_maquina (maquina_id, cliente_id, ajuste, estado) values ($1, $2, 'wpbt_desligar', 'aplicado')",
      [maquina.id, cliente.id],
    );
    const r = await get(t.app, `/api/maquinas/${maquina.id}/ajustes`, gestor);
    expect(r.statusCode, r.body).toBe(200);
    const linhas = r.json<Linha[]>();
    expect(linhas.map((l) => l.id)).toEqual([...AJUSTES_FASE_1]);
    expect(linhas.find((l) => l.id === 'wpbt_desligar')).toMatchObject({ estado: 'aplicado' });
    expect(linhas.find((l) => l.id === 'indexacao_desligar')).toMatchObject({ estado: 'desconhecido', atualizadoEm: null });
  });

  it('o portal do cliente não recebe a rota, mesmo da própria máquina', async () => {
    const { cookies } = await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [cliente.id] });
    expect((await get(t.app, `/api/maquinas/${maquina.id}/ajustes`, cookies)).statusCode).toBe(404);
  });

  it('o técnico não vê os ajustes de máquina fora da carteira', async () => {
    const { cookies } = await usuarioLogado(t.app, { perfis: ['tecnico'] });
    expect((await get(t.app, `/api/maquinas/${maquina.id}/ajustes`, cookies)).statusCode).toBe(404);
    const { cookies: daCarteira } = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [cliente.id] });
    expect((await get(t.app, `/api/maquinas/${maquina.id}/ajustes`, daCarteira)).statusCode).toBe(200);
  });
});

describe('lote', () => {
  it('ajustes nunca vão em lote', async () => {
    for (const acao of ['ajuste_aplicar', 'ajuste_desfazer', 'ajuste_ler']) {
      const r = await t.app.inject({
        method: 'POST',
        url: '/api/acoes-remotas/lote',
        payload: { acao, maquinaIds: [maquina.id] },
        cookies: gestor,
        headers: { origin: ORIGEM },
      });
      expect(r.statusCode, acao).toBe(400);
    }
  });
});
