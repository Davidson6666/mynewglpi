// The real result of the update search (2026-11-06, migration 0052): the agent reports counts (numbers) and a short list of TITLES
// (`detalhes`). The list is checked by the schema, by the database function and by a table constraint; only the update search may carry
// it; the team sees it in the history of the machine.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgenteFalso, gerarCodigo } from './helpers/agente-falso.js';
import {
  criarAppTeste,
  get,
  ORIGEM,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import {
  criarCliente,
  criarMaquina,
  encerrarConexoes,
  erroDoBanco,
  limparBanco,
  owner,
} from './helpers/db.js';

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

let cliente: Awaited<ReturnType<typeof criarCliente>>;
let maquina: Awaited<ReturnType<typeof criarMaquina>>;
let gestor: Cookies;
let agente: AgenteFalso;

const enviar = (cookies: Cookies, method: 'POST' | 'PUT', url: string, payload: object = {}) =>
  t.app.inject({ method, url, payload, cookies, headers: { origin: ORIGEM } });

beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  maquina = await criarMaquina(cliente, { nome: 'VENDAS' });
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, gestor, maquina.id));
  expect((await agente.batimento()).statusCode).toBe(200);
  await enviar(gestor, 'PUT', `/api/clientes/${cliente.id}/acoes-remotas`, { ativas: true });
});

/** Asks for an action and lets the agent pick it up. */
async function pedidaEEntregue(acao: string): Promise<string> {
  const r = await enviar(gestor, 'POST', `/api/maquinas/${maquina.id}/acoes`, { acao });
  expect(r.statusCode, r.body).toBe(201);
  const entregue = (await agente.acoes()).json<{ acoes: { id: string }[] }>().acoes[0]!;
  return entregue.id;
}

const historico = async () =>
  (await get(t.app, `/api/maquinas/${maquina.id}/acoes`, gestor)).json<
    Array<{
      estado: string;
      codigoResultado: string;
      numeros: Record<string, number>;
      detalhes?: string[] | null;
    }>
  >();

const resultado = {
  resultado: 'concluida',
  codigo: 'com_pendentes',
  numeros: {
    pendentes: 2,
    criticas: 1,
    importantes: 0,
    drivers: 1,
    baixadas: 0,
    reinicioPendente: 0,
  },
  detalhes: [
    'Atualização cumulativa 2026-10 para Windows 11 (KB5044284)',
    'Driver de áudio (1.0.4.55794)',
  ],
};

describe('o resultado da busca de atualizações', () => {
  it('guarda as contagens e a lista de títulos, e o histórico devolve os dois', async () => {
    const id = await pedidaEEntregue('windows_update_buscar');
    expect((await agente.resultadoDaAcao(id, resultado)).statusCode).toBe(200);
    const [a] = await historico();
    expect(a).toMatchObject({ estado: 'concluida', codigoResultado: 'com_pendentes' });
    expect(a?.numeros).toMatchObject({ pendentes: 2, criticas: 1, drivers: 1 });
    expect(a?.detalhes).toEqual(resultado.detalhes);
  });

  it('sem lista (em dia) o histórico não traz detalhes', async () => {
    const id = await pedidaEEntregue('windows_update_buscar');
    await agente.resultadoDaAcao(id, {
      resultado: 'concluida',
      codigo: 'em_dia',
      numeros: { pendentes: 0 },
    });
    const [a] = await historico();
    expect(a?.detalhes ?? null).toBeNull();
  });

  it('uma ação que não é a busca nunca leva lista de textos', async () => {
    const id = await pedidaEEntregue('correcao_rapida');
    const r = await agente.resultadoDaAcao(id, {
      resultado: 'concluida',
      codigo: 'ok',
      detalhes: ['qualquer texto'],
    });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    const [a] = await historico();
    expect(a?.estado).not.toBe('concluida');
  });

  it('recusa lista grande demais, texto longo, vazio, com controle ou que não é texto', async () => {
    const id = await pedidaEEntregue('windows_update_buscar');
    const ruins: unknown[] = [
      Array.from({ length: 31 }, (_, i) => `Atualização ${i}`),
      ['x'.repeat(201)],
      [''],
      ['com\nquebra'],
      ['com\u0000nulo'],
      [42],
      [{ titulo: 'x' }],
      'nao-e-lista',
    ];
    for (const [n, detalhes] of ruins.entries()) {
      const r = await agente.resultadoDaAcao(id, {
        resultado: 'concluida',
        codigo: 'com_pendentes',
        detalhes,
      });
      expect(r.statusCode, `caso ${n}`).toBe(400);
    }
    // After all that the action is still open and takes a good result.
    expect((await agente.resultadoDaAcao(id, resultado)).statusCode).toBe(200);
  });

  it('aceita 30 títulos de 200 caracteres (o limite exato)', async () => {
    const id = await pedidaEEntregue('windows_update_buscar');
    const detalhes = Array.from({ length: 30 }, (_, i) => `${i}`.padEnd(200, 'x'));
    expect(
      (
        await agente.resultadoDaAcao(id, {
          resultado: 'concluida',
          codigo: 'com_pendentes',
          detalhes,
        })
      ).statusCode,
    ).toBe(200);
    expect((await historico())[0]?.detalhes).toHaveLength(30);
  });
});

describe('o banco também guarda a regra (mesmo sem a API)', () => {
  it('a restrição recusa texto com controle, lista grande e detalhes em outra ação', async () => {
    const id = await pedidaEEntregue('windows_update_buscar');
    const gravar = (acao: string, detalhes: unknown) =>
      erroDoBanco(
        owner.pool.query('update acoes_remotas set detalhes = $1::jsonb, acao = $2 where id = $3', [
          JSON.stringify(detalhes),
          acao,
          id,
        ]),
      );
    expect(await gravar('windows_update_buscar', ['a\nb'])).toMatch(/acoes_remotas_detalhes/);
    expect(
      await gravar(
        'windows_update_buscar',
        Array.from({ length: 31 }, () => 'x'),
      ),
    ).toMatch(/acoes_remotas_detalhes/);
    expect(await gravar('windows_update_buscar', [1])).toMatch(/acoes_remotas_detalhes/);
    expect(await gravar('correcao_rapida', ['x'])).toMatch(/acoes_remotas_(detalhes|parametros)/);
  });
});

describe('quem vê a lista', () => {
  it('o cliente do portal nunca chega ao histórico das ações', async () => {
    const id = await pedidaEEntregue('windows_update_buscar');
    await agente.resultadoDaAcao(id, resultado);
    const { cookies: cli } = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      tipo: 'cliente',
      clientes: [cliente.id],
    });
    const r = await get(t.app, `/api/maquinas/${maquina.id}/acoes`, cli);
    expect(r.body).not.toContain('KB5044284');
  });
});
