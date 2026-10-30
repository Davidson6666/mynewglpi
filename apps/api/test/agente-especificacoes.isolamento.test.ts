// MANDATORY isolation test for the technical data of a machine (2026-10-26): a technician outside the customer's portfolio and a
// customer user never get the specifications, and the route never leaks the software list, the services or the AnyDesk ID.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgenteFalso, gerarCodigo, inventarioExemplo } from './helpers/agente-falso.js';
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

let maquinaId: string;
let tecnicoA: Cookies;
let tecnicoB: Cookies;
let clienteA: Cookies;
let clienteB: Cookies;
beforeEach(async () => {
  await limparBanco();
  const a = await criarCliente('Hospital A');
  const b = await criarCliente('Advocacia B');
  const m = await criarMaquina(a, { nome: 'PC-A' });
  maquinaId = m.id;
  tecnicoA = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
  tecnicoB = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [b.id] })).cookies;
  clienteA = (
    await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    })
  ).cookies;
  clienteB = (
    await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [b.id],
      unidades: [{ clienteId: b.id, unidadeId: b.unidadeId }],
    })
  ).cookies;
  const agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, tecnicoA, maquinaId));
  const inv = inventarioExemplo();
  inv.hardware.gpus = [
    { modelo: 'NVIDIA GeForce RTX 3050', memoriaBytes: 6_442_450_944, driver: '32.0.16.2101' },
  ];
  expect((await agente.inventario(inv)).statusCode).toBe(200);
});

const ler = (cookies?: Cookies) => get(t.app, `/api/maquinas/${maquinaId}/especificacoes`, cookies);

describe('especificações da máquina', () => {
  it('o técnico da carteira lê; o de outro cliente recebe 404 sem nenhum dado', async () => {
    const certo = await ler(tecnicoA);
    expect(certo.statusCode).toBe(200);
    expect(certo.body).toContain('RTX 3050');
    const errado = await ler(tecnicoB);
    expect(errado.statusCode).toBe(404);
    expect(errado.body).not.toContain('RTX');
  });

  it('nenhum usuário de cliente usa a rota (nem o da própria empresa), e sem login é 401', async () => {
    for (const cookies of [clienteA, clienteB]) {
      const r = await ler(cookies);
      expect(r.statusCode).toBeGreaterThanOrEqual(403);
      expect(r.body).not.toContain('RTX');
    }
    expect((await ler(undefined)).statusCode).toBe(401);
  });

  it('a resposta nunca leva programas, serviços nem o ID do AnyDesk', async () => {
    const { body } = await ler(tecnicoA);
    for (const proibido of [
      'software',
      'servicos',
      'anydesk',
      'AnyDesk',
      'philandro',
      'Spooler',
      '123456789',
    ]) {
      expect(body, proibido).not.toContain(proibido);
    }
    // The only thing taken from the list of programs is the NAME of a recognised browser (since agent 0.15.0), and nothing else of it.
    expect(JSON.parse(body).especificacoes.navegadores).toEqual(['Google Chrome']);
    expect(body.split('Google Chrome')).toHaveLength(2);
  });
});
