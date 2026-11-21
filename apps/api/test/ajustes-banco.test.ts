// The Windows tweaks in the database (2026-11-19, migration 0065; docs/superpowers/plans/2026-11-19-ajustes-do-windows-fase-1.md, Task 6):
// the catalog table is the shared list; applying and undoing need aplicar_ajustes; the id is checked by the request function against the
// catalog; the state is written only by the result of the agent; the application can read it (by RLS) but never write it.
import { AJUSTES, AJUSTES_QUE_REINICIAM, CLASSE_AJUSTE } from '@glpi/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgenteFalso, gerarCodigo, inventarioExemplo } from './helpers/agente-falso.js';
import { criarAppTeste, ORIGEM, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import {
  app,
  comoApp,
  criarCliente,
  criarMaquina,
  encerrarConexoes,
  erroDoBanco,
  limparBanco,
  owner,
} from './helpers/db.js';
import { sql } from 'drizzle-orm';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste({ config: { LIMITE_PUBLICO_POR_MIN: 5000, LIMITE_AGENTE_POR_MIN: 5000 } });
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let cliente: Cliente;
let maquina: Awaited<ReturnType<typeof criarMaquina>>;
let gestor: Cookies;
let gestorId: string;
let agente: AgenteFalso;

const enviar = (cookies: Cookies, method: 'POST' | 'PUT', url: string, payload: object = {}) =>
  t.app.inject({ method, url, payload, cookies, headers: { origin: ORIGEM } });
const pedir = (corpo: object, cookies = gestor, id = maquina.id) =>
  enviar(cookies, 'POST', `/api/maquinas/${id}/acoes`, corpo);
const estados = async () =>
  (
    await owner.pool.query<{ ajuste: string; estado: string; por_id: string }>(
      'select ajuste, estado, por_id from ajustes_da_maquina order by ajuste',
    )
  ).rows;

/** Hands the pending action to the agent and reports its result. */
async function concluir(resultado: object) {
  const a = (await agente.acoes()).json<{ acoes: Array<{ id: string }> }>().acoes[0]!;
  const r = await agente.resultadoDaAcao(a.id, resultado);
  expect(r.statusCode, r.body).toBe(200);
}

beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  maquina = await criarMaquina(cliente, { nome: 'VENDAS' });
  const g = await usuarioLogado(t.app, { perfis: ['gestor'] });
  gestor = g.cookies;
  gestorId = g.usuario.id;
  agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, gestor, maquina.id));
  expect((await agente.batimento()).statusCode).toBe(200);
  expect((await agente.inventario(inventarioExemplo())).statusCode).toBe(200);
  await enviar(gestor, 'PUT', `/api/clientes/${cliente.id}/acoes-remotas`, { ativas: true });
});

describe('catálogo de ajustes no banco', () => {
  it('a tabela tem exatamente os ids da lista compartilhada', async () => {
    const { rows } = await owner.pool.query<{ id: string }>('select id from ajustes_catalogo order by id');
    expect(rows.map((r) => r.id)).toEqual([...AJUSTES].sort());
  });

  it('a classe e o aviso de reinício de cada ajuste são os mesmos do contrato compartilhado', async () => {
    const { rows } = await owner.pool.query<{ id: string; classe: string; reinicia: boolean }>(
      'select id, classe, reinicia from ajustes_catalogo',
    );
    expect(rows).toHaveLength(AJUSTES.length);
    for (const r of rows) {
      expect(r.classe, r.id).toBe(CLASSE_AJUSTE[r.id as (typeof AJUSTES)[number]]);
      expect(r.reinicia, r.id).toBe(AJUSTES_QUE_REINICIAM.includes(r.id as (typeof AJUSTES)[number]));
    }
  });

  it('a função recusa um id que o banco não conhece, mesmo bem formado', async () => {
    await owner.pool.query("delete from ajustes_catalogo where id = 'wpbt_desligar'");
    try {
      expect((await pedir({ acao: 'ajuste_aplicar', alvo: 'wpbt_desligar' })).statusCode).toBe(400);
    } finally {
      await owner.pool.query("insert into ajustes_catalogo (id, classe, reinicia) values ('wpbt_desligar', 'essencial', true)");
    }
  });
});

describe('pedido de ajuste', () => {
  it('o gestor aplica, o alvo vai para a ação e o agente recebe só o código e o id', async () => {
    const r = await pedir({ acao: 'ajuste_aplicar', alvo: 'indexacao_desligar' });
    expect(r.statusCode, r.body).toBe(201);
    const entregue = (await agente.acoes()).json<{ acoes: Array<Record<string, unknown>> }>().acoes[0]!;
    expect(entregue).toMatchObject({ acao: 'ajuste_aplicar', alvo: 'indexacao_desligar' });
  });

  it('um ajuste pendente mantém a máquina ocupada por 35 minutos; a leitura, só por 15', async () => {
    // A feature or a removal can take many minutes: 20 minutes after it was delivered it still holds the machine.
    expect((await pedir({ acao: 'ajuste_aplicar', alvo: 'dotnet_ativar' })).statusCode).toBe(201);
    await owner.pool.query(
      "update acoes_remotas set pedida_em = now() - interval '20 minutes', entregue_em = now() - interval '19 minutes' where maquina_id = $1",
      [maquina.id],
    );
    expect((await pedir({ acao: 'ajuste_ler' })).statusCode).toBe(409);
    // After 36 minutes without an answer the machine is free again.
    await owner.pool.query("update acoes_remotas set pedida_em = now() - interval '36 minutes' where maquina_id = $1", [maquina.id]);
    expect((await pedir({ acao: 'ajuste_ler' })).statusCode).toBe(201);
    // A reading (15 minutes) pending for 20 minutes does not block.
    await owner.pool.query(
      "update acoes_remotas set pedida_em = now() - interval '20 minutes', entregue_em = now() - interval '19 minutes' where maquina_id = $1 and acao = 'ajuste_ler'",
      [maquina.id],
    );
    expect((await pedir({ acao: 'ajuste_aplicar', alvo: 'dotnet_ativar' })).statusCode).toBe(201);
  });

  it('ajuste_ler não aceita alvo e ajuste_aplicar exige um', async () => {
    expect((await pedir({ acao: 'ajuste_ler', alvo: 'wpbt_desligar' })).statusCode).toBe(400);
    expect((await pedir({ acao: 'ajuste_aplicar' })).statusCode).toBe(400);
    expect((await pedir({ acao: 'ajuste_ler' })).statusCode).toBe(201);
  });

  it('o técnico que roda ações lê o estado, mas não aplica nem desfaz sem aplicar_ajustes', async () => {
    const { cookies } = await usuarioLogado(t.app, {
      perfis: ['tecnico'],
      carteira: [cliente.id],
      individuais: [{ permissao: 'executar_acoes_remotas', concedida: true }],
    });
    expect((await pedir({ acao: 'ajuste_aplicar', alvo: 'wpbt_desligar' }, cookies)).statusCode).toBe(403);
    expect((await pedir({ acao: 'ajuste_desfazer', alvo: 'wpbt_desligar' }, cookies)).statusCode).toBe(403);
    expect((await pedir({ acao: 'ajuste_ler' }, cookies)).statusCode).toBe(201);
  });

  it('nem com aplicar_ajustes alguém mexe em máquina de cliente fora da carteira', async () => {
    const { cookies } = await usuarioLogado(t.app, {
      perfis: ['tecnico'],
      individuais: [
        { permissao: 'executar_acoes_remotas', concedida: true },
        { permissao: 'aplicar_ajustes', concedida: true },
      ],
    });
    expect((await pedir({ acao: 'ajuste_aplicar', alvo: 'wpbt_desligar' }, cookies)).statusCode).toBe(404);
  });
});

describe('estado dos ajustes', () => {
  it('aplicar e desfazer concluídos gravam o estado, com quem pediu', async () => {
    expect((await pedir({ acao: 'ajuste_aplicar', alvo: 'wpbt_desligar' })).statusCode).toBe(201);
    await concluir({ resultado: 'concluida', codigo: 'aplicado', numeros: { reinicia: 1 } });
    expect(await estados()).toEqual([{ ajuste: 'wpbt_desligar', estado: 'aplicado', por_id: gestorId }]);
    expect((await pedir({ acao: 'ajuste_desfazer', alvo: 'wpbt_desligar' })).statusCode).toBe(201);
    await concluir({ resultado: 'concluida', codigo: 'desfeito' });
    expect((await estados())[0]).toMatchObject({ ajuste: 'wpbt_desligar', estado: 'nao_aplicado' });
  });

  it('uma falha não muda o estado', async () => {
    expect((await pedir({ acao: 'ajuste_aplicar', alvo: 'wpbt_desligar' })).statusCode).toBe(201);
    await concluir({ resultado: 'falhou', codigo: 'ajuste' });
    expect(await estados()).toEqual([]);
  });

  it('a leitura grava cada linha válida e ignora o resto', async () => {
    expect((await pedir({ acao: 'ajuste_ler' })).statusCode).toBe(201);
    await concluir({
      resultado: 'concluida',
      codigo: 'lido',
      detalhes: ['wpbt_desligar:parcial', 'bitlocker_desligar:aplicado', 'indexacao_desligar:inventado', 'hibernacao_desligar:aplicado'],
    });
    expect((await estados()).map((e) => `${e.ajuste}:${e.estado}`)).toEqual([
      'hibernacao_desligar:aplicado',
      'wpbt_desligar:parcial',
    ]);
  });

  it('a leitura traz o catálogo inteiro: todos os ajustes ganham estado (achado no teste real de 2026-11-21: só os 30 primeiros ganhavam)', async () => {
    expect(AJUSTES.length).toBeGreaterThan(30);
    expect((await pedir({ acao: 'ajuste_ler' })).statusCode).toBe(201);
    await concluir({ resultado: 'concluida', codigo: 'lido', detalhes: AJUSTES.map((id) => `${id}:nao_aplicado`) });
    expect((await estados()).map((e) => e.ajuste).sort()).toEqual([...AJUSTES].sort());
  });

  it('só a leitura de ajustes passa de 30 textos: a busca do Windows Update continua limitada a 30', async () => {
    expect((await pedir({ acao: 'windows_update_buscar' })).statusCode).toBe(201);
    const a = (await agente.acoes()).json<{ acoes: Array<{ id: string }> }>().acoes[0]!;
    const r = await agente.resultadoDaAcao(a.id, {
      resultado: 'concluida',
      codigo: 'ok',
      detalhes: Array.from({ length: 31 }, (_, i) => `Atualização ${i + 1}`),
    });
    expect(r.statusCode).toBe(400);
  });

  it('a aplicação lê o estado pelo RLS, mas não escreve', async () => {
    await owner.pool.query(
      "insert into ajustes_da_maquina (maquina_id, cliente_id, ajuste, estado) values ($1, $2, 'wpbt_desligar', 'aplicado')",
      [maquina.id, cliente.id],
    );
    const outro = await criarCliente('Escritório B');
    const outraMaquina = await criarMaquina(outro, { nome: 'B-01' });
    await owner.pool.query(
      "insert into ajustes_da_maquina (maquina_id, cliente_id, ajuste, estado) values ($1, $2, 'wpbt_desligar', 'aplicado')",
      [outraMaquina.id, outro.id],
    );
    const { usuario } = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [cliente.id] });
    const vistos = await comoApp(usuario.id, (tx) => tx.execute(sql`select maquina_id from ajustes_da_maquina`));
    expect(vistos.rows.map((r) => r.maquina_id)).toEqual([maquina.id]);
    for (const comando of [
      sql`insert into ajustes_da_maquina (maquina_id, cliente_id, ajuste, estado) values (${maquina.id}, ${cliente.id}, 'hibernacao_desligar', 'aplicado')`,
      sql`update ajustes_da_maquina set estado = 'nao_aplicado'`,
      sql`delete from ajustes_da_maquina`,
    ]) {
      expect(await erroDoBanco(comoApp(usuario.id, (tx) => tx.execute(comando)))).toMatch(/permission denied|permissão negada/i);
    }
    expect(app).toBeDefined();
  });
});
