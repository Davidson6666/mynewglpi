// The legacy agent (David, 2026-11-06) only does inventory: the system refuses a remote action for a machine whose active agent is the
// legacy one, with a clear sentence, instead of leaving the request in a queue that nobody will ever read.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgenteFalso, gerarCodigo } from './helpers/agente-falso.js';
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
  t = await criarAppTeste({
    config: { LIMITE_PUBLICO_POR_MIN: 5000, LIMITE_AGENTE_POR_MIN: 5000 },
  });
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

const MENSAGEM =
  'Esta máquina usa o agente legado, que só faz inventário. Ações remotas não existem nela.';

let cliente: Awaited<ReturnType<typeof criarCliente>>;
let legada: Awaited<ReturnType<typeof criarMaquina>>;
let comum: Awaited<ReturnType<typeof criarMaquina>>;
let gestor: Cookies;

const enviar = (method: 'POST' | 'PUT', url: string, payload: object = {}) =>
  t.app.inject({ method, url, payload, cookies: gestor, headers: { origin: ORIGEM } });

beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  legada = await criarMaquina(cliente, { nome: 'PC-W7' });
  comum = await criarMaquina(cliente, { nome: 'PC-W11' });
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  const a7 = new AgenteFalso(t.app, 'a'.repeat(64), '1.0.0', 'windows-legado-386');
  await a7.registrarOuFalhar(await gerarCodigo(t.app, gestor, legada.id));
  expect((await a7.batimento({ versao: '1.0.0' })).statusCode).toBe(200);
  const a11 = new AgenteFalso(t.app, 'b'.repeat(64), '0.20.2');
  await a11.registrarOuFalhar(await gerarCodigo(t.app, gestor, comum.id));
  expect((await a11.batimento({ versao: '0.20.2' })).statusCode).toBe(200);
  expect(
    (await enviar('PUT', `/api/clientes/${cliente.id}/acoes-remotas`, { ativas: true })).statusCode,
  ).toBe(200);
});

const acoesGravadas = async (maquinaId: string) =>
  (
    await owner.pool.query('select count(*)::int as n from acoes_remotas where maquina_id = $1', [
      maquinaId,
    ])
  ).rows[0].n as number;

describe('ação remota para máquina de agente legado', () => {
  it('é recusada com 409 e a frase clara, e nada é gravado', async () => {
    const r = await enviar('POST', `/api/maquinas/${legada.id}/acoes`, { acao: 'rede_limpar_dns' });
    expect(r.statusCode).toBe(409);
    expect(r.json().mensagem).toBe(MENSAGEM);
    expect(await acoesGravadas(legada.id)).toBe(0);
  });

  it('no lote, a máquina legada aparece recusada com a mesma frase e a comum segue', async () => {
    const r = await enviar('POST', '/api/acoes-remotas/lote', {
      acao: 'gerar_nfo',
      maquinaIds: [legada.id, comum.id],
    });
    expect(r.statusCode).toBe(200);
    const itens = r.json<{ itens: { maquinaId: string; ok: boolean; texto?: string }[] }>().itens;
    expect(itens.find((i) => i.maquinaId === legada.id)).toMatchObject({
      ok: false,
      texto: MENSAGEM,
    });
    expect(itens.find((i) => i.maquinaId === comum.id)).toMatchObject({ ok: true });
    expect(await acoesGravadas(legada.id)).toBe(0);
  });

  it('a máquina de agente comum continua aceitando', async () => {
    const r = await enviar('POST', `/api/maquinas/${comum.id}/acoes`, { acao: 'rede_limpar_dns' });
    expect(r.statusCode).toBe(201);
    expect(await acoesGravadas(comum.id)).toBe(1);
  });
});
