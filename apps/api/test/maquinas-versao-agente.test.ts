// The agent version on the machine list (David, 2026-11-07): the team sees which version each machine runs, to find the ones still on an old
// one. Customers never get it.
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
let velhaA: { id: string };
let novaA: { id: string };
let semAgenteA: { id: string };
let velhaB: { id: string };

async function comAgente(maquinaId: string, impressao: string, versao: string) {
  const a = new AgenteFalso(t.app, impressao, versao);
  await a.registrarOuFalhar(await gerarCodigo(t.app, gestor, maquinaId));
}

beforeEach(async () => {
  await limparBanco();
  const a = await criarCliente('Hospital A');
  const b = await criarCliente('Escritório B');
  velhaA = await criarMaquina(a, { nome: 'PC-VELHA-A' });
  novaA = await criarMaquina(a, { nome: 'PC-NOVA-A' });
  semAgenteA = await criarMaquina(a, { nome: 'PC-SEM-AGENTE' });
  velhaB = await criarMaquina(b, { nome: 'PC-VELHA-B' });
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  tecnicoDoA = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
  await comAgente(velhaA.id, '1'.repeat(64), '0.16.0');
  await comAgente(novaA.id, '2'.repeat(64), '0.21.0');
  await comAgente(velhaB.id, '3'.repeat(64), '0.16.0');
});

type Linha = { id: string; versaoAgente?: string | null };
const lista = async (cookies: Cookies, consulta = '') =>
  (await get(t.app, `/api/maquinas${consulta}`, cookies)).json<Linha[]>();

describe('a versão do agente na lista de máquinas', () => {
  it('a equipe vê a versão de cada máquina, e null para a que não tem agente', async () => {
    const l = await lista(gestor);
    expect(l.find((m) => m.id === velhaA.id)?.versaoAgente).toBe('0.16.0');
    expect(l.find((m) => m.id === novaA.id)?.versaoAgente).toBe('0.21.0');
    expect(l.find((m) => m.id === velhaB.id)?.versaoAgente).toBe('0.16.0');
    expect(l.find((m) => m.id === semAgenteA.id)?.versaoAgente).toBeNull();
  });

  it('o técnico vê a versão só das máquinas da sua carteira', async () => {
    const l = await lista(tecnicoDoA);
    expect(l.map((m) => m.id).sort()).toEqual([velhaA.id, novaA.id, semAgenteA.id].sort());
    expect(l.find((m) => m.id === velhaA.id)?.versaoAgente).toBe('0.16.0');
  });
});
