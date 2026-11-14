// Scheduled and repeated actions, through the API (2026-11-14; docs/superpowers/specs/2026-11-14-agendar-acoes-design.md): the team creates,
// lists, pauses and deletes the schedules of a customer on the screen of the customer, sees how each occurrence went machine by machine,
// and the minute job (the same runner of the other jobs) asks the actions.
import type { AgendamentoDoCliente, OcorrenciaDoAgendamento } from '@glpi/shared';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { executarTarefas } from '../src/chamados/tarefas.js';
import { TelegramFalso } from '../src/chamados/telegram.js';
import { agentes } from '../src/db/schema.js';
import {
  criarAppTeste,
  get,
  ORIGEM,
  post,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import {
  criarCliente,
  criarMaquina,
  encerrarConexoes,
  limparBanco,
  owner,
  sistema,
} from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste({
    config: { LIMITE_PUBLICO_POR_MIN: 5000 },
  });
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let gestor: Cookies;
let tecnicoA: Cookies;
let tecnicoB: Cookies;
let semPermissao: Cookies;
let portal: Cookies;

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Escritório B');
  await owner.pool.query('update clientes set acoes_remotas_ativas = true');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  const executar = [{ permissao: 'executar_acoes_remotas' as const, concedida: true }];
  tecnicoA = (
    await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id], individuais: executar })
  ).cookies;
  tecnicoB = (
    await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [b.id], individuais: executar })
  ).cookies;
  semPermissao = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
  portal = (await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [a.id] })).cookies;
});

const hex64 = () => (randomUUID() + randomUUID()).replaceAll('-', '');
async function maquinaOnline(c: Cliente, nome: string) {
  const m = await criarMaquina(c, {
    nome,
    statusAgente: 'com_agente',
    ultimoContatoEm: new Date(),
  });
  await owner.db.insert(agentes).values({
    maquinaId: m.id,
    clienteId: c.id,
    tokenHash: hex64(),
    impressaoHash: hex64(),
    versao: '0.21.0',
  });
  return m;
}
const enviar = (cookies: Cookies, method: 'PUT' | 'DELETE', url: string, payload?: object) =>
  t.app.inject({ method, url, payload, cookies, headers: { origin: ORIGEM } });
const criar = (cookies: Cookies, cliente: Cliente, corpo: object = {}) =>
  post(
    t.app,
    `/api/clientes/${cliente.id}/agendamentos`,
    { acao: 'correcao_rapida', alvo: 'todas', repeticao: 'diaria', hora: '22:00', ...corpo },
    cookies,
  );
const listar = (cookies: Cookies, cliente: Cliente) =>
  get(t.app, `/api/clientes/${cliente.id}/agendamentos`, cookies);
const dependencias = () => ({
  db: sistema.db,
  telegram: new TelegramFalso(),
  appUrl: 'https://chamados.exemplo',
  maxTentativas: 5,
});
const vencer = (id: string) =>
  owner.pool.query(
    `update agendamentos set proxima_em = now() - interval '1 minute' where id = $1`,
    [id],
  );

describe('criar e listar', () => {
  it('cria, devolve o id, e a lista traz a próxima ocorrência, quem criou e o que foi pedido', async () => {
    const r = await criar(tecnicoA, a, { nome: 'Limpeza da madrugada', janelaHoras: 6 });
    expect(r.statusCode, r.body).toBe(201);
    const { id } = r.json<{ id: string }>();
    const lista = (await listar(tecnicoA, a)).json<AgendamentoDoCliente[]>();
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({
      id,
      nome: 'Limpeza da madrugada',
      acao: 'correcao_rapida',
      alvo: 'todas',
      repeticao: 'diaria',
      hora: '22:00',
      janelaHoras: 6,
      ativo: true,
      concluido: false,
      ultima: null,
      maquinaIds: [],
    });
    expect(new Date(lista[0]!.proximaEm!).getTime()).toBeGreaterThan(Date.now());
    expect(lista[0]!.criadoPor).toBeTruthy();
  });

  it('só as máquinas escolhidas voltam na lista', async () => {
    const m = await maquinaOnline(a, 'PC-1');
    await criar(gestor, a, { alvo: 'selecionadas', maquinaIds: [m.id] });
    const [item] = (await listar(gestor, a)).json<AgendamentoDoCliente[]>();
    expect(item!.maquinaIds).toEqual([m.id]);
  });

  it('o que está errado volta com frase clara: campo desconhecido, ação proibida, máquina de outro cliente, data no passado', async () => {
    expect((await criar(gestor, a, { acao: 'reiniciar' })).statusCode).toBe(400);
    expect((await criar(gestor, a, { qualquer: 1 })).statusCode).toBe(400);
    expect((await criar(gestor, a, { repeticao: 'semanal' })).statusCode).toBe(400);
    const alheia = await maquinaOnline(b, 'PC-B');
    const r = await criar(gestor, a, { alvo: 'selecionadas', maquinaIds: [alheia.id] });
    expect(r.statusCode).toBe(400);
    expect(r.json().mensagem).toMatch(/deste cliente/);
    const passado = await criar(gestor, a, { repeticao: 'uma_vez', dataInicial: '2020-01-01' });
    expect(passado.statusCode).toBe(400);
    expect(passado.json().mensagem).toMatch(/já passaram/);
  });

  it('cada cliente tem no máximo 30 agendamentos', async () => {
    for (let i = 0; i < 30; i++) expect((await criar(gestor, a)).statusCode).toBe(201);
    const r = await criar(gestor, a);
    expect(r.statusCode).toBe(409);
    expect(r.json().mensagem).toMatch(/30/);
  });
});

describe('quem pode e quem enxerga', () => {
  it('sem a permissão de pedir ações, o portal e quem não tem acesso ao cliente ficam de fora', async () => {
    expect((await criar(semPermissao, a)).statusCode).toBe(403);
    expect((await listar(semPermissao, a)).statusCode).toBe(403);
    expect((await criar(portal, a)).statusCode).toBe(404);
    expect((await listar(portal, a)).statusCode).toBe(404);
    expect((await get(t.app, `/api/clientes/${a.id}/agendamentos`)).statusCode).toBe(401);
  });

  it('o técnico de outro cliente não cria, não lista e não mexe no agendamento do cliente da carteira alheia', async () => {
    const { id } = (await criar(gestor, a)).json<{ id: string }>();
    expect((await criar(tecnicoB, a)).statusCode).toBe(404);
    expect((await listar(tecnicoB, a)).statusCode).toBe(404);
    expect(
      (await enviar(tecnicoB, 'PUT', `/api/agendamentos/${id}/ativo`, { ativo: false })).statusCode,
    ).toBe(404);
    expect((await enviar(tecnicoB, 'DELETE', `/api/agendamentos/${id}`)).statusCode).toBe(404);
    expect((await get(t.app, `/api/agendamentos/${id}/ocorrencias`, tecnicoB)).statusCode).toBe(
      404,
    );
    expect((await listar(gestor, a)).json<AgendamentoDoCliente[]>()).toHaveLength(1);
  });

  it('o agendamento do cliente A nunca aparece na lista do cliente B', async () => {
    await criar(gestor, a);
    expect((await listar(gestor, b)).json<AgendamentoDoCliente[]>()).toEqual([]);
  });
});

describe('pausar, retomar e apagar', () => {
  it('pausa e retoma (a lista mostra), e apagar tira da lista', async () => {
    const { id } = (await criar(gestor, a)).json<{ id: string }>();
    expect(
      (await enviar(gestor, 'PUT', `/api/agendamentos/${id}/ativo`, { ativo: false })).statusCode,
    ).toBe(204);
    expect((await listar(gestor, a)).json<AgendamentoDoCliente[]>()[0]!.ativo).toBe(false);
    expect(
      (await enviar(gestor, 'PUT', `/api/agendamentos/${id}/ativo`, { ativo: true })).statusCode,
    ).toBe(204);
    expect((await listar(gestor, a)).json<AgendamentoDoCliente[]>()[0]!.ativo).toBe(true);
    expect((await enviar(gestor, 'DELETE', `/api/agendamentos/${id}`)).statusCode).toBe(204);
    expect((await listar(gestor, a)).json<AgendamentoDoCliente[]>()).toEqual([]);
    expect((await enviar(gestor, 'DELETE', `/api/agendamentos/${id}`)).statusCode).toBe(404);
    expect(
      (await enviar(gestor, 'PUT', `/api/agendamentos/${id}/ativo`, { ativo: true })).statusCode,
    ).toBe(404);
  });

  it('o corpo precisa dizer só "ativo"', async () => {
    const { id } = (await criar(gestor, a)).json<{ id: string }>();
    expect((await enviar(gestor, 'PUT', `/api/agendamentos/${id}/ativo`, {})).statusCode).toBe(400);
    expect(
      (await enviar(gestor, 'PUT', `/api/agendamentos/${id}/ativo`, { ativo: false, x: 1 }))
        .statusCode,
    ).toBe(400);
  });
});

describe('a rotina de cada minuto pede as ações e a tela vê o resultado', () => {
  it('o mesmo executarTarefas abre, pede e mostra: uma máquina pedida, uma desligada, e o corte da janela marca a que pulou', async () => {
    const ligada = await maquinaOnline(a, 'PC-LIGADO');
    const dormindo = await maquinaOnline(a, 'PC-DORMINDO');
    await owner.pool.query(
      `update maquinas set ultimo_contato_em = now() - interval '3 hours' where id = $1`,
      [dormindo.id],
    );
    const { id } = (await criar(tecnicoA, a, { acao: 'medir_temperatura' })).json<{ id: string }>();
    await vencer(id);
    await executarTarefas(dependencias());

    const [item] = (await listar(tecnicoA, a)).json<AgendamentoDoCliente[]>();
    expect(item!.ultima).toMatchObject({ fechada: false, total: 1, emAndamento: 1, puladas: 0 });
    // the action exists, asked by the technician, like any other action of the screen
    const acoes = (await owner.pool.query(`select maquina_id, acao from acoes_remotas`)).rows;
    expect(acoes).toEqual([{ maquina_id: ligada.id, acao: 'medir_temperatura' }]);

    await owner.pool.query(
      `update agendamento_ocorrencias set fecha_em = now() - interval '1 minute'`,
    );
    await executarTarefas(dependencias());
    const [depois] = (await listar(tecnicoA, a)).json<AgendamentoDoCliente[]>();
    expect(depois!.ultima).toMatchObject({ fechada: true, total: 2, emAndamento: 1, puladas: 1 });

    const [oc] = (await get(t.app, `/api/agendamentos/${id}/ocorrencias`, tecnicoA)).json<
      OcorrenciaDoAgendamento[]
    >();
    expect(oc!.fechada).toBe(true);
    const porNome = Object.fromEntries(oc!.execucoes.map((e) => [e.maquina, e]));
    expect(porNome['PC-LIGADO']).toMatchObject({ resultado: 'pedida', estado: 'aguardando' });
    expect(porNome['PC-DORMINDO']).toMatchObject({
      resultado: 'pulada',
      motivo: 'desligada',
      estado: null,
    });
  });

  it('o resultado final de uma ação pedida vem da própria ação', async () => {
    const m = await maquinaOnline(a, 'PC-1');
    const { id } = (await criar(gestor, a)).json<{ id: string }>();
    await vencer(id);
    await executarTarefas(dependencias());
    await owner.pool.query(
      `update acoes_remotas set entregue_em = now(), concluida_em = now(), resultado = 'concluida' where maquina_id = $1`,
      [m.id],
    );
    const [item] = (await listar(gestor, a)).json<AgendamentoDoCliente[]>();
    expect(item!.ultima).toMatchObject({ total: 1, concluidas: 1, emAndamento: 0, falhas: 0 });
    const [oc] = (await get(t.app, `/api/agendamentos/${id}/ocorrencias`, gestor)).json<
      OcorrenciaDoAgendamento[]
    >();
    expect(oc!.execucoes[0]).toMatchObject({
      maquina: 'PC-1',
      resultado: 'pedida',
      estado: 'concluida',
    });
  });

  it('uma recusa do sistema aparece como recusada, com o motivo', async () => {
    await maquinaOnline(a, 'PC-1');
    const { id } = (await criar(gestor, a)).json<{ id: string }>();
    await owner.pool.query(`update clientes set acoes_remotas_ativas = false where id = $1`, [
      a.id,
    ]);
    await vencer(id);
    await executarTarefas(dependencias());
    const [item] = (await listar(gestor, a)).json<AgendamentoDoCliente[]>();
    expect(item!.ultima).toMatchObject({ total: 1, recusadas: 1 });
    const [oc] = (await get(t.app, `/api/agendamentos/${id}/ocorrencias`, gestor)).json<
      OcorrenciaDoAgendamento[]
    >();
    expect(oc!.execucoes[0]).toMatchObject({ resultado: 'recusada', motivo: 'acoes_desligadas' });
  });

  it('o resultado das ocorrências só vai para quem enxerga o cliente', async () => {
    await maquinaOnline(a, 'PC-1');
    const { id } = (await criar(gestor, a)).json<{ id: string }>();
    await vencer(id);
    await executarTarefas(dependencias());
    expect((await get(t.app, `/api/agendamentos/${id}/ocorrencias`, portal)).statusCode).toBe(404);
    expect((await get(t.app, `/api/agendamentos/${id}/ocorrencias`, tecnicoB)).statusCode).toBe(
      404,
    );
    expect(
      (await get(t.app, `/api/agendamentos/${randomUUID()}/ocorrencias`, gestor)).statusCode,
    ).toBe(404);
  });
});
