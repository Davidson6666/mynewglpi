// MANDATORY isolation tests for the remote actions (stage 5, step 8). An action of customer A is never seen, asked for or reported
// by anyone of customer B (team, customer user or agent); the application role cannot write the queue nor the switch of a customer
// by itself; and a customer user reaches none of the routes.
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
let a: Cliente;
let b: Cliente;
let maquinaA: { id: string };
let maquinaB: { id: string };
let tecnicoA: { usuario: { id: string }; cookies: Cookies };
let tecnicoB: { usuario: { id: string }; cookies: Cookies };
let gestor: Cookies;
let clienteA: { usuario: { id: string }; cookies: Cookies };
let agenteA: AgenteFalso;
let agenteB: AgenteFalso;
let acaoA: string;

const permissao = [{ permissao: 'executar_acoes_remotas' as const, concedida: true }];
const enviar = (cookies: Cookies, method: 'POST' | 'PUT', url: string, payload: object = {}) =>
  t.app.inject({ method, url, payload, cookies, headers: { origin: ORIGEM } });

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  maquinaA = await criarMaquina(a, { nome: 'PC-A' });
  maquinaB = await criarMaquina(b, { nome: 'PC-B' });
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  tecnicoA = await usuarioLogado(t.app, {
    perfis: ['tecnico'],
    carteira: [a.id],
    individuais: permissao,
  });
  tecnicoB = await usuarioLogado(t.app, {
    perfis: ['tecnico'],
    carteira: [b.id],
    individuais: permissao,
  });
  clienteA = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
  });
  agenteA = new AgenteFalso(t.app, 'a'.repeat(64));
  agenteB = new AgenteFalso(t.app, 'b'.repeat(64));
  await agenteA.registrarOuFalhar(await gerarCodigo(t.app, gestor, maquinaA.id));
  await agenteB.registrarOuFalhar(await gerarCodigo(t.app, gestor, maquinaB.id));
  await agenteA.batimento();
  await agenteB.batimento();
  for (const c of [a, b])
    expect(
      (await enviar(gestor, 'PUT', `/api/clientes/${c.id}/acoes-remotas`, { ativas: true }))
        .statusCode,
    ).toBe(200);
  acaoA = (
    await enviar(tecnicoA.cookies, 'POST', `/api/maquinas/${maquinaA.id}/acoes`, {
      acao: 'rede_limpar_dns',
    })
  ).json().id;
});

describe('quem pode pedir e ver', () => {
  it('o técnico de outro cliente não pede, não vê o histórico e recebe 404 sem dado nenhum', async () => {
    const pedido = await enviar(tecnicoB.cookies, 'POST', `/api/maquinas/${maquinaA.id}/acoes`, {
      acao: 'reiniciar',
    });
    expect(pedido.statusCode).toBe(404);
    const historico = await get(t.app, `/api/maquinas/${maquinaA.id}/acoes`, tecnicoB.cookies);
    expect(historico.json()).toEqual([]);
    expect(historico.body).not.toContain(acaoA);
    // Nothing was written for A by the attempt.
    expect(
      (
        await owner.pool.query(
          'select count(*)::int as n from acoes_remotas where maquina_id = $1',
          [maquinaA.id],
        )
      ).rows[0].n,
    ).toBe(1);
  });

  it('o técnico de outro cliente não liga nem desliga o recurso do cliente A (nem tem a permissão para isso)', async () => {
    expect(
      (
        await enviar(tecnicoB.cookies, 'PUT', `/api/clientes/${a.id}/acoes-remotas`, {
          ativas: false,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await owner.pool.query('select acoes_remotas_ativas from clientes where id = $1', [a.id]))
        .rows[0].acoes_remotas_ativas,
    ).toBe(true);
  });

  it('nenhum usuário de cliente usa as rotas (nem o da própria empresa) e o histórico não aparece para ele', async () => {
    expect(
      (
        await enviar(clienteA.cookies, 'POST', `/api/maquinas/${maquinaA.id}/acoes`, {
          acao: 'reiniciar',
        })
      ).statusCode,
    ).toBeGreaterThanOrEqual(403);
    expect(
      (
        await enviar(clienteA.cookies, 'PUT', `/api/clientes/${a.id}/acoes-remotas`, {
          ativas: true,
        })
      ).statusCode,
    ).toBeGreaterThanOrEqual(403);
    const lista = await get(t.app, `/api/maquinas/${maquinaA.id}/acoes`, clienteA.cookies);
    expect(lista.body).not.toContain(acaoA);
    expect(
      await comoApp(clienteA.usuario.id, (tx) => tx.execute(sql`select id from acoes_remotas`)),
    ).toHaveProperty('rows', []);
  });

  it('as funções do banco recusam quem não é da equipe ou está fora da carteira, mesmo chamadas direto', async () => {
    const chamadas = [
      sql`select acao_remota_pedir(${maquinaA.id}::uuid, 'reiniciar', null)`,
      sql`select cliente_acoes_remotas_definir(${a.id}::uuid, false)`,
    ];
    for (const quem of [clienteA.usuario.id, tecnicoB.usuario.id]) {
      for (const c of chamadas)
        expect(await erroDoBanco(comoApp(quem, (tx) => tx.execute(c)))).toMatch(/sem_permissao/);
    }
  });
});

describe('o agente', () => {
  it('só recebe as ações da PRÓPRIA máquina, e só uma vez', async () => {
    expect((await agenteB.acoes()).json()).toEqual({ ativas: true, acoes: [] });
    const r = (await agenteA.acoes()).json();
    expect(r.acoes).toHaveLength(1);
    expect(r.acoes[0].id).toBe(acaoA);
  });

  it('não consegue fechar a ação de outra máquina (404) nem mudar o resultado da sua depois de fechada', async () => {
    await agenteA.acoes();
    expect(
      (await agenteB.resultadoDaAcao(acaoA, { resultado: 'concluida', codigo: 'ok' })).statusCode,
    ).toBe(404);
    expect(
      (await owner.pool.query('select concluida_em from acoes_remotas where id = $1', [acaoA]))
        .rows[0].concluida_em,
    ).toBeNull();
    expect(
      (await agenteA.resultadoDaAcao(acaoA, { resultado: 'concluida', codigo: 'ok' })).statusCode,
    ).toBe(200);
    await agenteA.resultadoDaAcao(acaoA, { resultado: 'falhou', codigo: 'x' });
    expect(
      (await owner.pool.query('select resultado from acoes_remotas where id = $1', [acaoA])).rows[0]
        .resultado,
    ).toBe('concluida');
  });

  it('desligar o recurso do cliente A não mexe no cliente B', async () => {
    const acaoB = (
      await enviar(tecnicoB.cookies, 'POST', `/api/maquinas/${maquinaB.id}/acoes`, {
        acao: 'rede_limpar_dns',
      })
    ).json().id;
    await enviar(gestor, 'PUT', `/api/clientes/${a.id}/acoes-remotas`, { ativas: false });
    expect((await agenteA.acoes()).json()).toEqual({ ativas: false, acoes: [] });
    expect((await agenteB.acoes()).json().acoes[0]?.id).toBe(acaoB);
  });
});

describe('quem sou eu', () => {
  it('cada agente recebe só o código da sua máquina, nunca o de outra', async () => {
    expect((await agenteA.eu()).json()).toEqual({ maquinaId: maquinaA.id });
    expect((await agenteB.eu()).json()).toEqual({ maquinaId: maquinaB.id });
  });

  it('o usuário de cliente e a equipe não têm esta rota (ela é só do agente)', async () => {
    for (const cookies of [clienteA.cookies, gestor]) {
      expect((await get(t.app, '/api/agente/eu', cookies)).statusCode).toBe(401);
    }
  });
});

describe('a aplicação não escreve sozinha', () => {
  it('nenhum papel da aplicação insere, altera ou apaga a fila de ações', async () => {
    const quem = tecnicoA.usuario.id;
    const comandos = [
      sql`insert into acoes_remotas (cliente_id, maquina_id, acao, pedida_por_id, expira_em) values (${a.id}::uuid, ${maquinaA.id}::uuid, 'reiniciar', ${quem}::uuid, now() + interval '10 minutes')`,
      sql`update acoes_remotas set acao = 'reiniciar'`,
      sql`update acoes_remotas set resultado = 'concluida', concluida_em = now()`,
      sql`delete from acoes_remotas`,
    ];
    for (const c of comandos)
      expect(await erroDoBanco(comoApp(quem, (tx) => tx.execute(c)))).toMatch(
        /permission denied|row-level security/,
      );
    expect((await owner.pool.query('select acao from acoes_remotas')).rows).toEqual([
      { acao: 'rede_limpar_dns' },
    ]);
  });

  it('nem a chave do recurso do cliente muda por UPDATE direto (nem de quem pode editar clientes), nem na criação', async () => {
    await enviar(gestor, 'PUT', `/api/clientes/${a.id}/acoes-remotas`, { ativas: false });
    const gestorId = (
      await owner.pool.query(
        "select u.id from usuarios u join usuario_perfis up on up.usuario_id = u.id join perfis p on p.id = up.perfil_id where p.codigo = 'gestor' limit 1",
      )
    ).rows[0].id;
    const direto = await erroDoBanco(
      comoApp(gestorId, (tx) =>
        tx.execute(sql`update clientes set acoes_remotas_ativas = true where id = ${a.id}::uuid`),
      ),
    );
    expect(direto).toMatch(/somente_leitura|permission denied/);
    expect(
      (await owner.pool.query('select acoes_remotas_ativas from clientes where id = $1', [a.id]))
        .rows[0].acoes_remotas_ativas,
    ).toBe(false);
    const insercao = await erroDoBanco(
      comoApp(gestorId, (tx) =>
        tx.execute(
          sql`insert into clientes (codigo_cliente, razao_social, acoes_remotas_ativas) values ('ZZ-1', 'Cliente ZZ', true)`,
        ),
      ),
    );
    expect(insercao).toMatch(/somente_leitura|permission denied/);
  });

  it('a coluna do resultado e o prazo não aceitam texto fora do contrato (nem pelo dono do banco)', async () => {
    const ruins = [
      "update acoes_remotas set acao = 'cmd /c dir'",
      "update acoes_remotas set resultado = 'ok', concluida_em = now()",
      "update acoes_remotas set resultado = 'falhou', concluida_em = now(), codigo_resultado = 'C:\\x'",
      'update acoes_remotas set prazo_segundos = 5',
      "update acoes_remotas set resultado = 'falhou'",
    ];
    for (const c of ruins)
      expect(await erroDoBanco(owner.pool.query(c)), c).toMatch(/violates check constraint/);
  });
});
