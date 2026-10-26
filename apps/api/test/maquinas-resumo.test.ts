// The numbers behind the visual cleanup (2026-10-26): the machine list carries the agent state and the IP, the customer list counts
// online machines and machines waiting for approval, and /api/maquinas/resumo feeds the top of the panel. Each customer's numbers
// stay inside the portfolio of who asks.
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

let a: Awaited<ReturnType<typeof criarCliente>>;
let b: Awaited<ReturnType<typeof criarCliente>>;
let tecnicoA: Cookies;
let tecnicoB: Cookies;
let gestor: Cookies;
const minutos = (n: number) => new Date(Date.now() - n * 60_000);

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  await criarMaquina(a, {
    nome: 'ONLINE-1',
    statusAgente: 'com_agente',
    ultimoContatoEm: minutos(2),
    ipInterno: '192.168.1.20',
  });
  await criarMaquina(a, {
    nome: 'OFFLINE-1',
    statusAgente: 'com_agente',
    ultimoContatoEm: minutos(120),
  });
  await criarMaquina(a, { nome: 'SEMAGENTE-1' });
  await criarMaquina(a, {
    nome: 'PENDENTE-1',
    statusAgente: 'com_agente',
    ultimoContatoEm: minutos(1),
    pendenteAprovacao: true,
  });
  await criarMaquina(a, { nome: 'DESATIVADA-1', ativo: false });
  await criarMaquina(b, {
    nome: 'B-ONLINE',
    statusAgente: 'com_agente',
    ultimoContatoEm: minutos(1),
  });
  tecnicoA = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
  tecnicoB = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [b.id] })).cookies;
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
});

describe('lista de máquinas', () => {
  it('leva o estado do agente, o último contato, o IP e o setor, para a tela agrupar e mostrar online/offline', async () => {
    const lista = (await get(t.app, `/api/maquinas?clienteId=${a.id}`, tecnicoA)).json<
      {
        nome: string;
        statusAgente: string;
        ultimoContatoEm: string | null;
        ipInterno: string | null;
        setorId: string | null;
        pendenteAprovacao: boolean;
      }[]
    >();
    const por = Object.fromEntries(lista.map((m) => [m.nome, m]));
    expect(por['ONLINE-1']).toMatchObject({
      statusAgente: 'com_agente',
      ipInterno: '192.168.1.20',
    });
    expect(por['ONLINE-1']?.ultimoContatoEm).toBeTruthy();
    expect(por['SEMAGENTE-1']).toMatchObject({ statusAgente: 'sem_agente', ultimoContatoEm: null });
    expect(por['PENDENTE-1']?.pendenteAprovacao).toBe(true);
    expect(por['DESATIVADA-1']).toBeUndefined();
  });
});

describe('lista de clientes', () => {
  it('conta online e as que aguardam aprovação, sem misturar com as ativas', async () => {
    const lista = (await get(t.app, '/api/clientes', gestor)).json<
      { nome: string; maquinasAtivas: number; maquinasOnline: number; maquinasAguardando: number }[]
    >();
    const hospital = lista.find((c) => c.nome === 'Hospital A');
    // active = ONLINE-1, OFFLINE-1, SEMAGENTE-1 (the pending one and the deactivated one are not counted)
    expect(hospital).toMatchObject({ maquinasAtivas: 3, maquinasOnline: 1, maquinasAguardando: 1 });
    expect(lista.find((c) => c.nome === 'Advocacia B')).toMatchObject({
      maquinasAtivas: 1,
      maquinasOnline: 1,
      maquinasAguardando: 0,
    });
  });
});

describe('GET /api/maquinas/resumo', () => {
  it('soma por estado e lista as que estão sem contato há mais tempo', async () => {
    const r = await get(t.app, '/api/maquinas/resumo', gestor);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({
      total: 4,
      online: 2,
      offline: 1,
      semAgente: 1,
      aguardandoAprovacao: 1,
    });
    expect(r.json().semContatoHaMaisTempo.map((m: { nome: string }) => m.nome)).toEqual([
      'OFFLINE-1',
    ]);
  });

  it('cada técnico vê só os números da sua carteira', async () => {
    const doA = (await get(t.app, '/api/maquinas/resumo', tecnicoA)).json();
    expect(doA).toMatchObject({
      total: 3,
      online: 1,
      offline: 1,
      semAgente: 1,
      aguardandoAprovacao: 1,
    });
    expect(JSON.stringify(doA)).not.toContain('B-ONLINE');
    const doB = (await get(t.app, '/api/maquinas/resumo', tecnicoB)).json();
    expect(doB).toMatchObject({
      total: 1,
      online: 1,
      offline: 0,
      semAgente: 0,
      aguardandoAprovacao: 0,
      semContatoHaMaisTempo: [],
    });
    expect(JSON.stringify(doB)).not.toContain('Hospital A');
  });

  it('sem login é 401', async () => {
    expect((await get(t.app, '/api/maquinas/resumo')).statusCode).toBe(401);
  });
});
