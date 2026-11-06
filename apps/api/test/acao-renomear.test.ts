// Renaming the computer (2026-10-30, migration 0044): the team asks for a new Windows name; the name is checked by the same rule in the
// API, in the database function and by a table constraint; the agent receives it and nothing else; the name of the machine in this
// system changes only when the agent reports success AND the technician asked for it. Isolation: the same checks of every action.
import { sql } from 'drizzle-orm';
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
  comoApp,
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

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let cliente: Cliente;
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

const pedir = (corpo: object, id = maquina.id) =>
  enviar(gestor, 'POST', `/api/maquinas/${id}/acoes`, { acao: 'renomear_computador', ...corpo });
const nomeNoSistema = async () =>
  (await owner.pool.query('select nome from maquinas where id = $1', [maquina.id])).rows[0]?.nome;
const acaoNoBanco = async () => (await owner.pool.query('select * from acoes_remotas')).rows[0];

/** The agent receives the action. */
async function entregue() {
  const r = await agente.acoes();
  expect(r.statusCode).toBe(200);
  return r.json<{
    acoes: Array<{
      id: string;
      acao: string;
      prazoSegundos: number | null;
      nomeNovo?: string | null;
      reiniciarDepois?: boolean;
    }>;
  }>().acoes[0]!;
}

describe('o pedido', () => {
  it('grava o nome pedido e as duas opções (desmarcadas por padrão) e o agente recebe só isso', async () => {
    const r = await pedir({ nomeNovo: 'VENDAS-01' });
    expect(r.statusCode, r.body).toBe(201);
    const linha = await acaoNoBanco();
    expect(linha).toMatchObject({
      acao: 'renomear_computador',
      nome_novo: 'VENDAS-01',
      reiniciar_depois: false,
      atualizar_nome_sistema: false,
      prazo_segundos: null,
    });
    const a = await entregue();
    expect(a).toMatchObject({
      acao: 'renomear_computador',
      nomeNovo: 'VENDAS-01',
      reiniciarDepois: false,
      prazoSegundos: null,
    });
  });

  it('com o reinício pedido, guarda o aviso (300 s por padrão, ou o que a pessoa escolheu)', async () => {
    expect((await pedir({ nomeNovo: 'PC-1', reiniciarDepois: true })).statusCode).toBe(201);
    expect((await acaoNoBanco()).prazo_segundos).toBe(300);
    expect((await entregue()).reiniciarDepois).toBe(true);
    await owner.pool.query('delete from acoes_remotas');
    expect(
      (await pedir({ nomeNovo: 'PC-1', reiniciarDepois: true, prazoSegundos: 600 })).statusCode,
    ).toBe(201);
    expect((await acaoNoBanco()).prazo_segundos).toBe(600);
  });

  it('renomear com reinício "agora, sem aviso": prazo 0, e o agente recebe a marca agora', async () => {
    expect(
      (await pedir({ nomeNovo: 'PC-1', reiniciarDepois: true, prazoSegundos: 0 })).statusCode,
    ).toBe(201);
    expect((await acaoNoBanco()).prazo_segundos).toBe(0);
    const a = await entregue();
    expect(a).toMatchObject({
      acao: 'renomear_computador',
      reiniciarDepois: true,
      prazoSegundos: 0,
    });
    expect((a as { agora?: boolean }).agora).toBe(true);
    // Without the restart, a time is never kept, zero included.
    await owner.pool.query('delete from acoes_remotas');
    expect((await pedir({ nomeNovo: 'PC-2', prazoSegundos: 0 })).statusCode).toBe(201);
    expect((await acaoNoBanco()).prazo_segundos).toBeNull();
    expect(((await entregue()) as { agora?: boolean }).agora).toBeUndefined();
  });

  it('o nome ruim é recusado na API (400) e nada é gravado', async () => {
    for (const nomeNovo of ['', 'A'.repeat(16), '12345', 'PC 1', 'PC;calc', '-PC', 'PC-', 'PÇ']) {
      expect((await pedir({ nomeNovo })).statusCode, nomeNovo).toBe(400);
    }
    expect((await pedir({})).statusCode).toBe(400);
    expect((await owner.pool.query('select 1 from acoes_remotas')).rowCount).toBe(0);
  });

  it('o nome e as opções só valem para esta ação', async () => {
    for (const extra of [
      { nomeNovo: 'PC-1' },
      { reiniciarDepois: true },
      { atualizarNomeSistema: true },
    ]) {
      const r = await enviar(gestor, 'POST', `/api/maquinas/${maquina.id}/acoes`, {
        acao: 'limpar_temporarios',
        ...extra,
      });
      expect(r.statusCode).toBe(400);
    }
  });

  it('o banco repete a regra do nome (a função recusa) e a tabela também (restrição)', async () => {
    const usuarioId = (await usuarioLogado(t.app, { perfis: ['gestor'] })).usuario.id;
    const chamar = (nome: string) =>
      comoApp(usuarioId, (tx) =>
        tx.execute(
          sql`select acao_remota_pedir(${maquina.id}::uuid, 'renomear_computador', null::integer, ${nome}, false, false)`,
        ),
      );
    for (const nome of ['PC 1', '12345', 'A'.repeat(16), "x'; drop table maquinas;--"]) {
      expect(await erroDoBanco(chamar(nome)), nome).toMatch(/acao_invalida/);
    }
    // The table refuses a row that carries a name for another action, or a rename without a name.
    const inserir = (acao: string, nome: string | null) =>
      owner.pool.query(
        `insert into acoes_remotas (cliente_id, maquina_id, acao, pedida_por_id, expira_em, nome_novo)
         select $1, $2, $3, (select id from usuarios limit 1), now() + interval '10 minutes', $4`,
        [cliente.id, maquina.id, acao, nome],
      );
    await expect(inserir('limpar_temporarios', 'PC-1')).rejects.toThrow(/acoes_remotas_parametros/);
    await expect(inserir('renomear_computador', null)).rejects.toThrow(/acoes_remotas_parametros/);
    await expect(inserir('renomear_computador', 'PC 1')).rejects.toThrow(/acoes_remotas_nome_novo/);
  });

  it('o histórico mostra o nome pedido', async () => {
    await pedir({ nomeNovo: 'VENDAS-01' });
    const lista = (await get(t.app, `/api/maquinas/${maquina.id}/acoes`, gestor)).json<
      Array<{ acao: string; nomeNovo?: string | null; codigoResultado?: string | null }>
    >();
    expect(lista[0]).toMatchObject({ acao: 'renomear_computador', nomeNovo: 'VENDAS-01' });
  });

  it('não vai em lote', async () => {
    const r = await enviar(gestor, 'POST', '/api/acoes-remotas/lote', {
      acao: 'renomear_computador',
      maquinaIds: [maquina.id],
    });
    expect(r.statusCode).toBe(400);
  });
});

describe('o resultado e o nome da máquina no sistema', () => {
  async function pedirEResponder(opcoes: object, resultado: { resultado: string; codigo: string }) {
    expect((await pedir({ nomeNovo: 'VENDAS-01', ...opcoes })).statusCode).toBe(201);
    const a = await entregue();
    const r = await agente.resultadoDaAcao(a.id, resultado);
    expect(r.statusCode, r.body).toBe(200);
  }

  it('com a opção marcada e o Windows confirmando, o nome no sistema muda (e fica no histórico da máquina)', async () => {
    await pedirEResponder(
      { atualizarNomeSistema: true },
      { resultado: 'concluida', codigo: 'renomeado' },
    );
    expect(await nomeNoSistema()).toBe('VENDAS-01');
    const eventos = (
      await owner.pool.query(
        "select * from eventos_maquina where maquina_id = $1 and dados_novos::text like '%VENDAS-01%'",
        [maquina.id],
      )
    ).rows;
    expect(eventos.length).toBeGreaterThan(0);
  });

  it('sem a opção marcada, o nome no sistema fica como está', async () => {
    await pedirEResponder({}, { resultado: 'concluida', codigo: 'renomeado' });
    expect(await nomeNoSistema()).toBe('VENDAS');
  });

  it('se o Windows não conseguiu, o nome no sistema não muda mesmo com a opção marcada', async () => {
    await pedirEResponder(
      { atualizarNomeSistema: true },
      { resultado: 'falhou', codigo: 'dominio' },
    );
    expect(await nomeNoSistema()).toBe('VENDAS');
  });

  it('só muda o nome no sistema com um código que confirma o renomeio do Windows', async () => {
    await pedirEResponder({ atualizarNomeSistema: true }, { resultado: 'concluida', codigo: 'ok' });
    expect(await nomeNoSistema()).toBe('VENDAS');
  });

  it('um segundo relato da mesma ação não renomeia de novo', async () => {
    await pedirEResponder(
      { atualizarNomeSistema: true },
      { resultado: 'concluida', codigo: 'renomeado' },
    );
    await owner.pool.query("update maquinas set nome = 'MUDEI-A-MAO' where id = $1", [maquina.id]);
    const linha = await acaoNoBanco();
    const r = await agente.resultadoDaAcao(linha.id, {
      resultado: 'concluida',
      codigo: 'renomeado',
    });
    expect(r.statusCode).toBeLessThan(500);
    expect(await nomeNoSistema()).toBe('MUDEI-A-MAO');
  });

  it('o histórico devolve o código fixo do resultado, para a tela explicar o que aconteceu', async () => {
    await pedirEResponder({}, { resultado: 'falhou', codigo: 'dominio' });
    const lista = (await get(t.app, `/api/maquinas/${maquina.id}/acoes`, gestor)).json<
      Array<{ codigoResultado?: string | null }>
    >();
    expect(lista[0]?.codigoResultado).toBe('dominio');
  });
});

describe('as mesmas travas de toda ação', () => {
  it('sem a permissão de ações remotas, o técnico não pede', async () => {
    const tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [cliente.id] }))
      .cookies;
    const r = await enviar(tecnico, 'POST', `/api/maquinas/${maquina.id}/acoes`, {
      acao: 'renomear_computador',
      nomeNovo: 'PC-1',
    });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect((await owner.pool.query('select 1 from acoes_remotas')).rowCount).toBe(0);
  });

  it('máquina de outro cliente da carteira não aceita o pedido', async () => {
    const outro = await criarCliente('Hospital B');
    const mOutro = await criarMaquina(outro, { nome: 'PC-B' });
    const tecnico = (
      await usuarioLogado(t.app, {
        perfis: ['tecnico'],
        carteira: [cliente.id],
        individuais: [{ permissao: 'executar_acoes_remotas', concedida: true }],
      })
    ).cookies;
    const r = await enviar(tecnico, 'POST', `/api/maquinas/${mOutro.id}/acoes`, {
      acao: 'renomear_computador',
      nomeNovo: 'PC-1',
    });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect((await owner.pool.query('select 1 from acoes_remotas')).rowCount).toBe(0);
  });

  it('com as ações desligadas no cliente, recusa como as outras', async () => {
    await enviar(gestor, 'PUT', `/api/clientes/${cliente.id}/acoes-remotas`, { ativas: false });
    expect((await pedir({ nomeNovo: 'PC-1' })).statusCode).toBe(409);
  });
});
