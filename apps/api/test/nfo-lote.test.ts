// msinfo32 in a batch (2026-10-30): the team marks many machines of a customer and asks for the file of all of them; each machine goes
// through the same checks as a single action, a refusal on one never stops the others, and the central list shows every file with
// the name of its machine and never crosses customers.
import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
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

const XML = `<?xml version="1.0"?>\n<MsInfo>${'<Category name="Resumo"><Data>Valor</Data></Category>'.repeat(40)}</MsInfo>\n`;
const GZ = gzipSync(Buffer.from(XML));

const enviar = (cookies: Cookies, method: 'POST' | 'PUT', url: string, payload: object = {}) =>
  t.app.inject({ method, url, payload, cookies, headers: { origin: ORIGEM } });

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
type Maquina = Awaited<ReturnType<typeof criarMaquina>>;
let cliente: Cliente;
let maquinas: Maquina[];
let agentes: AgenteFalso[];
let gestor: Cookies;

beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  maquinas = [];
  agentes = [];
  for (const nome of ['PC-1', 'PC-2']) {
    const m = await criarMaquina(cliente, { nome });
    const a = new AgenteFalso(t.app);
    await a.registrarOuFalhar(await gerarCodigo(t.app, gestor, m.id));
    expect((await a.batimento()).statusCode).toBe(200);
    maquinas.push(m);
    agentes.push(a);
  }
  await enviar(gestor, 'PUT', `/api/clientes/${cliente.id}/acoes-remotas`, { ativas: true });
});

const lote = (cookies: Cookies, corpo: object) =>
  enviar(cookies, 'POST', '/api/acoes-remotas/lote', corpo);
const acoes = async () => (await owner.pool.query('select * from acoes_remotas')).rows;

interface Item {
  maquinaId: string;
  ok: boolean;
  acaoId?: string;
  motivo?: string;
  texto?: string;
}

describe('pedido em lote', () => {
  it('pede o msinfo32 de todas as máquinas marcadas, e só delas', async () => {
    const terceira = await criarMaquina(cliente, { nome: 'PC-3-nao-marcada' });
    const r = await lote(gestor, { acao: 'gerar_nfo', maquinaIds: maquinas.map((m) => m.id) });
    expect(r.statusCode, r.body).toBe(200);
    const { itens } = r.json<{ itens: Item[] }>();
    expect(itens).toHaveLength(2);
    expect(itens.every((i) => i.ok && i.acaoId)).toBe(true);
    const linhas = await acoes();
    expect(linhas).toHaveLength(2);
    expect(linhas.every((l) => l.acao === 'gerar_nfo')).toBe(true);
    expect(linhas.some((l) => l.maquina_id === terceira.id)).toBe(false);
    for (const a of agentes) expect((await a.acoes()).json().acoes).toHaveLength(1);
  });

  it('uma máquina recusada não derruba as outras e o motivo vem por máquina', async () => {
    const semAgente = await criarMaquina(cliente, { nome: 'PC-sem-agente' });
    const r = await lote(gestor, {
      acao: 'gerar_nfo',
      maquinaIds: [maquinas[0]!.id, semAgente.id, maquinas[1]!.id],
    });
    expect(r.statusCode, r.body).toBe(200);
    const { itens } = r.json<{ itens: Item[] }>();
    expect(itens.map((i) => i.ok)).toEqual([true, false, true]);
    expect(itens[1]?.motivo).toBeTruthy();
    expect(itens[1]?.texto).toMatch(/[a-z]/i);
    expect(await acoes()).toHaveLength(2);
  });

  it('pedir de novo enquanto há uma ação em andamento vira recusa por máquina (não duplica)', async () => {
    const ids = maquinas.map((m) => m.id);
    await lote(gestor, { acao: 'gerar_nfo', maquinaIds: ids });
    const r = await lote(gestor, { acao: 'gerar_nfo', maquinaIds: ids });
    const { itens } = r.json<{ itens: Item[] }>();
    expect(itens.every((i) => !i.ok && i.motivo === 'acao_em_andamento')).toBe(true);
    expect(await acoes()).toHaveLength(2);
  });

  it('só aceita gerar_nfo; lista vazia, repetida ou grande demais é recusada', async () => {
    const ids = maquinas.map((m) => m.id);
    for (const corpo of [
      { acao: 'reiniciar', maquinaIds: ids },
      { acao: 'limpar_temporarios', maquinaIds: ids },
      { acao: 'gerar_nfo', maquinaIds: [] },
      { acao: 'gerar_nfo', maquinaIds: [ids[0], ids[0]] },
      { acao: 'gerar_nfo', maquinaIds: Array.from({ length: 101 }, () => randomUUID()) },
      { acao: 'gerar_nfo', maquinaIds: ['nao-e-uuid'] },
    ]) {
      expect((await lote(gestor, corpo)).statusCode).toBe(400);
    }
    expect(await acoes()).toHaveLength(0);
  });

  it('quem não tem a permissão de ações remotas não pede em lote', async () => {
    const semPermissao = (await usuarioLogado(t.app, { perfis: ['tecnico'] })).cookies;
    const r = await lote(semPermissao, { acao: 'gerar_nfo', maquinaIds: [maquinas[0]!.id] });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect(await acoes()).toHaveLength(0);
  });

  it('máquina de um cliente fora da carteira do técnico não é aceita', async () => {
    const outro = await criarCliente('Hospital B');
    const mOutro = await criarMaquina(outro, { nome: 'PC-B' });
    const tecnico = (
      await usuarioLogado(t.app, {
        perfis: ['tecnico'],
        carteira: [cliente.id],
        individuais: [{ permissao: 'executar_acoes_remotas', concedida: true }],
      })
    ).cookies;
    const r = await lote(tecnico, { acao: 'gerar_nfo', maquinaIds: [mOutro.id] });
    const itens = r.json<{ itens?: Item[] }>().itens;
    expect(r.statusCode >= 400 || itens?.every((i) => !i.ok)).toBe(true);
    expect((await acoes()).some((a) => a.maquina_id === mOutro.id)).toBe(false);
  });
});

describe('lista central de arquivos do cliente', () => {
  async function enviarArquivo(i: number) {
    const m = maquinas[i]!;
    const r = await enviar(gestor, 'POST', `/api/maquinas/${m.id}/acoes`, { acao: 'gerar_nfo' });
    const acaoId = r.json<{ id: string }>().id;
    expect((await agentes[i]!.acoes()).json().acoes[0]?.id).toBe(acaoId);
    expect((await agentes[i]!.enviarNfo(acaoId, GZ)).statusCode).toBe(201);
  }

  it('lista os arquivos de todas as máquinas do cliente com o nome da máquina', async () => {
    await enviarArquivo(0);
    await enviarArquivo(1);
    const r = await get(t.app, `/api/clientes/${cliente.id}/nfo`, gestor);
    expect(r.statusCode, r.body).toBe(200);
    const lista = r.json<Array<Record<string, unknown>>>();
    expect(lista).toHaveLength(2);
    expect(lista.map((l) => l.maquinaNome).sort()).toEqual(['PC-1', 'PC-2']);
    expect(lista[0]).toMatchObject({ tamanhoBytes: Buffer.byteLength(XML) });
    expect(lista.every((l) => typeof l.maquinaId === 'string')).toBe(true);
    expect(JSON.stringify(lista)).not.toContain('chave');
  });

  it('nunca mistura clientes: a lista de um cliente não traz arquivo do outro', async () => {
    await enviarArquivo(0);
    const outro = await criarCliente('Hospital B');
    const r = await get(t.app, `/api/clientes/${outro.id}/nfo`, gestor);
    expect(r.statusCode).toBe(200);
    expect(r.json<unknown[]>()).toHaveLength(0);
  });

  it('exige a permissão baixar_nfo; o portal não vê nada', async () => {
    await enviarArquivo(0);
    const tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [cliente.id] }))
      .cookies;
    expect(
      (await get(t.app, `/api/clientes/${cliente.id}/nfo`, tecnico)).statusCode,
    ).toBeGreaterThanOrEqual(400);
    const portal = (
      await usuarioLogado(t.app, { perfis: ['cliente'], tipo: 'cliente', clientes: [cliente.id] })
    ).cookies;
    expect(
      (await get(t.app, `/api/clientes/${cliente.id}/nfo`, portal)).statusCode,
    ).toBeGreaterThanOrEqual(400);
  });
});
