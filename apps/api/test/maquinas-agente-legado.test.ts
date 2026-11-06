// The legacy agent (David, 2026-11-06) on the machine list and on the machine record: the team sees which machines run it, can filter
// by it, and a technician sees only the machines of the customers of their own portfolio.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgenteFalso, gerarCodigo } from './helpers/agente-falso.js';
import { criarAppTeste, get, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco } from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste({
    config: { LIMITE_PUBLICO_POR_MIN: 5000, LIMITE_AGENTE_POR_MIN: 5000 },
  });
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

let gestor: Cookies;
let tecnicoDoA: Cookies;
let w7A: { id: string };
let w11A: { id: string };
let w7B: { id: string };
let semAgenteA: { id: string };

async function comAgente(maquinaId: string, impressao: string, legado: boolean) {
  const a = new AgenteFalso(
    t.app,
    impressao,
    legado ? '1.0.0' : '0.20.2',
    legado ? 'windows-legado-amd64' : undefined,
  );
  await a.registrarOuFalhar(await gerarCodigo(t.app, gestor, maquinaId));
}

beforeEach(async () => {
  await limparBanco();
  const a = await criarCliente('Hospital A');
  const b = await criarCliente('Escritório B');
  w7A = await criarMaquina(a, { nome: 'PC-W7-A' });
  w11A = await criarMaquina(a, { nome: 'PC-W11-A' });
  semAgenteA = await criarMaquina(a, { nome: 'PC-SEM-AGENTE' });
  w7B = await criarMaquina(b, { nome: 'PC-W7-B' });
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  tecnicoDoA = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
  await comAgente(w7A.id, '1'.repeat(64), true);
  await comAgente(w11A.id, '2'.repeat(64), false);
  await comAgente(w7B.id, '3'.repeat(64), true);
});

type Linha = { id: string; agenteLegado?: boolean };
const lista = async (cookies: Cookies, consulta = '') =>
  (await get(t.app, `/api/maquinas${consulta}`, cookies)).json<Linha[]>();

describe('a lista de máquinas', () => {
  it('a equipe vê quais máquinas usam o agente legado', async () => {
    const l = await lista(gestor);
    expect(l.find((m) => m.id === w7A.id)?.agenteLegado).toBe(true);
    expect(l.find((m) => m.id === w7B.id)?.agenteLegado).toBe(true);
    expect(l.find((m) => m.id === w11A.id)?.agenteLegado).toBe(false);
    expect(l.find((m) => m.id === semAgenteA.id)?.agenteLegado).toBe(false);
  });

  it('o filtro "Windows antigo" devolve só as máquinas de agente legado', async () => {
    const l = await lista(gestor, '?agenteLegado=1');
    expect(l.map((m) => m.id).sort()).toEqual([w7A.id, w7B.id].sort());
  });

  it('o técnico só vê, no filtro, as máquinas dos clientes da sua carteira', async () => {
    const l = await lista(tecnicoDoA, '?agenteLegado=1');
    expect(l.map((m) => m.id)).toEqual([w7A.id]);
    // And never the machine of the customer outside the portfolio, even asking for it directly.
    expect((await get(t.app, `/api/maquinas/${w7B.id}`, tecnicoDoA)).statusCode).toBe(404);
  });
});

describe('a ficha da máquina', () => {
  it('diz se o agente é o legado', async () => {
    expect((await get(t.app, `/api/maquinas/${w7A.id}`, gestor)).json().agenteLegado).toBe(true);
    expect((await get(t.app, `/api/maquinas/${w11A.id}`, gestor)).json().agenteLegado).toBe(false);
    expect((await get(t.app, `/api/maquinas/${semAgenteA.id}`, gestor)).json().agenteLegado).toBe(
      false,
    );
  });
});
