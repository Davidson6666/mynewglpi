// MANDATORY isolation tests for deployment by customer code (stage 5, step 7). A machine that came from an installer is PENDING:
// no customer user sees it (portal, ficha, direct database read) until the team approves it, and a refused one stays hidden. The
// codes and the approval belong to the team, inside its portfolio: a technician of another customer cannot generate, list, revoke,
// approve or refuse anything of customer A. The application role cannot touch the new column or the table of codes by itself.
import { LIMITE_PADRAO_IMPLANTACAO } from '@glpi/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgenteFalso, gerarCodigoImplantacao } from './helpers/agente-falso.js';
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
let gestor: Cookies;
let tecnicoA: { usuario: { id: string }; cookies: Cookies };
let tecnicoB: { usuario: { id: string }; cookies: Cookies };
let clienteA: { usuario: { id: string }; cookies: Cookies };
let clienteB: { usuario: { id: string }; cookies: Cookies };
let maquinaId: string;
let codigoId: string;

const enviar = (cookies: Cookies, method: 'POST' | 'DELETE', url: string, payload: object = {}) =>
  t.app.inject({ method, url, payload, cookies, headers: { origin: ORIGEM } });

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  tecnicoA = await usuarioLogado(t.app, {
    perfis: ['tecnico'],
    carteira: [a.id],
    individuais: [{ permissao: 'cadastrar_maquinas', concedida: true }],
  });
  tecnicoB = await usuarioLogado(t.app, {
    perfis: ['tecnico'],
    carteira: [b.id],
    individuais: [{ permissao: 'cadastrar_maquinas', concedida: true }],
  });
  clienteA = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
  });
  clienteB = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [b.id],
    unidades: [{ clienteId: b.id, unidadeId: b.unidadeId }],
  });
  // Both technicians were GIVEN the permission to register machines, so only the portfolio keeps them apart.
  // The gestor generates the code of A and an installer deploys a machine with it: it is born pending in A.
  const codigo = await gerarCodigoImplantacao(t.app, gestor, a.id);
  const agente = new AgenteFalso(t.app);
  expect((await agente.implantarOuFalhar(codigo, 'PC-NOVO')).pendente).toBe(true);
  maquinaId = (await owner.pool.query('select id from maquinas where cliente_id = $1', [a.id]))
    .rows[0].id;
  codigoId = (
    await owner.pool.query('select id from codigos_implantacao where cliente_id = $1', [a.id])
  ).rows[0].id;
});

const pendente = async () =>
  (
    await owner.pool.query('select pendente_aprovacao, ativo from maquinas where id = $1', [
      maquinaId,
    ])
  ).rows[0];

describe('a pending machine is invisible to every customer user', () => {
  it('the customer of the same company does not see it in the portal, by list or by id', async () => {
    const lista = await get(t.app, '/api/portal/maquinas', clienteA.cookies);
    expect(lista.statusCode).toBe(200);
    expect(JSON.stringify(lista.json())).not.toContain('PC-NOVO');
    const direto = await get(t.app, `/api/portal/maquinas/${maquinaId}`, clienteA.cookies);
    expect(direto.statusCode).toBe(404);
  });

  it('a direct read of the table, as the customer, returns no pending row (and the team still sees it)', async () => {
    const comoCliente = await comoApp(clienteA.usuario.id, (tx) =>
      tx.execute(sql`select id from maquinas`),
    );
    expect(comoCliente.rows).toHaveLength(0);
    const comoEquipe = await comoApp(tecnicoA.usuario.id, (tx) =>
      tx.execute(sql`select id from maquinas`),
    );
    expect(comoEquipe.rows).toHaveLength(1);
  });

  it('after the approval the customer of A sees it, and the customer of B still does not', async () => {
    expect(
      (await enviar(tecnicoA.cookies, 'POST', `/api/maquinas/${maquinaId}/aprovar`)).statusCode,
    ).toBe(200);
    const lista = await get(t.app, '/api/portal/maquinas', clienteA.cookies);
    expect(JSON.stringify(lista.json())).toContain('PC-NOVO');
    const deB = await get(t.app, '/api/portal/maquinas', clienteB.cookies);
    expect(JSON.stringify(deB.json())).not.toContain('PC-NOVO');
    expect(
      (await get(t.app, `/api/portal/maquinas/${maquinaId}`, clienteB.cookies)).statusCode,
    ).toBe(404);
  });

  it('a refused machine stays hidden from the customer', async () => {
    expect((await enviar(gestor, 'POST', `/api/maquinas/${maquinaId}/recusar`)).statusCode).toBe(
      200,
    );
    const lista = await get(t.app, '/api/portal/maquinas', clienteA.cookies);
    expect(JSON.stringify(lista.json())).not.toContain('PC-NOVO');
    expect(
      (await get(t.app, `/api/portal/maquinas/${maquinaId}`, clienteA.cookies)).statusCode,
    ).toBe(404);
    const linha = await pendente();
    expect(linha.ativo).toBe(false);
    expect(linha.pendente_aprovacao).toBe(true);
  });
});

describe('the codes and the approval belong to the team, inside its portfolio', () => {
  it('a customer user reaches none of the team routes', async () => {
    for (const cookies of [clienteA.cookies, clienteB.cookies]) {
      expect(
        (await get(t.app, `/api/clientes/${a.id}/implantacao`, cookies)).statusCode,
      ).toBeGreaterThanOrEqual(403);
      expect(
        (await get(t.app, '/api/maquinas-pendentes', cookies)).statusCode,
      ).toBeGreaterThanOrEqual(403);
      expect(
        (await enviar(cookies, 'POST', `/api/clientes/${a.id}/implantacao`)).statusCode,
      ).toBeGreaterThanOrEqual(403);
      expect(
        (await enviar(cookies, 'DELETE', `/api/implantacao/${codigoId}`)).statusCode,
      ).toBeGreaterThanOrEqual(403);
      expect(
        (await enviar(cookies, 'POST', `/api/maquinas/${maquinaId}/aprovar`)).statusCode,
      ).toBeGreaterThanOrEqual(403);
      expect(
        (await enviar(cookies, 'POST', `/api/maquinas/${maquinaId}/recusar`)).statusCode,
      ).toBeGreaterThanOrEqual(403);
    }
    const linha = await pendente();
    expect(linha.pendente_aprovacao).toBe(true);
    expect(linha.ativo).toBe(true);
    expect(
      (
        await owner.pool.query('select revogado_em from codigos_implantacao where id = $1', [
          codigoId,
        ])
      ).rows[0].revogado_em,
    ).toBeNull();
  });

  it('a technician of another customer cannot generate, list, revoke, approve or refuse anything of A', async () => {
    expect(
      (await enviar(tecnicoB.cookies, 'POST', `/api/clientes/${a.id}/implantacao`)).statusCode,
    ).toBe(404);
    expect(
      (await get(t.app, `/api/clientes/${a.id}/implantacao`, tecnicoB.cookies)).statusCode,
    ).toBe(404);
    expect(
      (await enviar(tecnicoB.cookies, 'DELETE', `/api/implantacao/${codigoId}`)).statusCode,
    ).toBe(404);
    expect(
      (await enviar(tecnicoB.cookies, 'POST', `/api/maquinas/${maquinaId}/aprovar`)).statusCode,
    ).toBe(404);
    expect(
      (await enviar(tecnicoB.cookies, 'POST', `/api/maquinas/${maquinaId}/recusar`)).statusCode,
    ).toBe(404);
    expect((await get(t.app, '/api/maquinas-pendentes', tecnicoB.cookies)).json()).toEqual([]);
    const linha = await pendente();
    expect(linha.pendente_aprovacao).toBe(true);
    expect(linha.ativo).toBe(true);
    expect(
      (
        await owner.pool.query('select revogado_em from codigos_implantacao where id = $1', [
          codigoId,
        ])
      ).rows[0].revogado_em,
    ).toBeNull();
    expect(
      (
        await owner.pool.query(
          "select 1 from auditoria where acao in ('maquina_aprovada','maquina_recusada','implantacao_codigo_revogado')",
        )
      ).rows,
    ).toHaveLength(0);
  });

  it('the technician of A sees the pending machine of A in the list, and only that one', async () => {
    const lista = (await get(t.app, '/api/maquinas-pendentes', tecnicoA.cookies)).json<
      { nome: string; clienteId: string }[]
    >();
    expect(lista.map((m) => [m.nome, m.clienteId])).toEqual([['PC-NOVO', a.id]]);
  });

  it('the database functions refuse a customer user and a team user outside the portfolio, even called directly', async () => {
    for (const quem of [clienteA.usuario.id, tecnicoB.usuario.id]) {
      for (const chamada of [
        sql`select maquina_aprovar(${maquinaId}::uuid)`,
        sql`select maquina_recusar(${maquinaId}::uuid)`,
        sql`select implantacao_revogar_codigo(${codigoId}::uuid)`,
        sql`select * from implantacao_gerar_codigo(${a.id}::uuid, null, ${'f'.repeat(64)}, 7, 20)`,
      ]) {
        expect(await erroDoBanco(comoApp(quem, (tx) => tx.execute(chamada)))).toMatch(
          /sem_permissao/,
        );
      }
    }
    expect((await pendente()).pendente_aprovacao).toBe(true);
  });

  it('a code of A creates a machine only in A, whatever the installer says', async () => {
    const codigo = await gerarCodigoImplantacao(t.app, tecnicoA.cookies, a.id);
    const agente = new AgenteFalso(t.app, 'b'.repeat(64));
    const r = await t.app.inject({
      method: 'POST',
      url: '/api/agente/implantar',
      payload: {
        codigo,
        nome: 'PC-2',
        impressao: agente.impressao,
        versao: agente.versao,
        clienteId: b.id,
      },
    });
    expect(r.statusCode).toBe(400);
    await agente.implantarOuFalhar(codigo, 'PC-2');
    expect(
      (
        await owner.pool.query('select count(*)::int as n from maquinas where cliente_id = $1', [
          b.id,
        ])
      ).rows[0].n,
    ).toBe(0);
  });
});

describe('the application role cannot change the pending mark or the codes by itself', () => {
  it('refuses a direct UPDATE of pendente_aprovacao by the team, and a customer user does not even reach the row', async () => {
    const atualizar = sql`update maquinas set pendente_aprovacao = false where id = ${maquinaId}::uuid`;
    expect(await erroDoBanco(comoApp(tecnicoA.usuario.id, (tx) => tx.execute(atualizar)))).toMatch(
      /somente_leitura|permission denied/,
    );
    expect((await comoApp(clienteA.usuario.id, (tx) => tx.execute(atualizar))).rowCount).toBe(0);
    expect((await pendente()).pendente_aprovacao).toBe(true);
  });

  it('refuses insert, update and delete in the table of codes, and the hash column cannot be read', async () => {
    const quem = tecnicoA.usuario.id;
    const comandos = [
      sql`insert into codigos_implantacao (cliente_id, unidade_id, codigo_hash, gerado_por_id, expira_em, limite) values (${a.id}::uuid, ${a.unidadeId}::uuid, ${'e'.repeat(64)}, ${quem}::uuid, now() + interval '1 day', 5)`,
      sql`update codigos_implantacao set limite = 200, revogado_em = null`,
      sql`delete from codigos_implantacao`,
      sql`select codigo_hash from codigos_implantacao`,
    ];
    for (const c of comandos)
      expect(await erroDoBanco(comoApp(quem, (tx) => tx.execute(c)))).toMatch(
        /permission denied|row-level security/,
      );
    const linha = (
      await owner.pool.query('select limite, usadas from codigos_implantacao where id = $1', [
        codigoId,
      ])
    ).rows[0];
    expect(linha).toEqual({ limite: LIMITE_PADRAO_IMPLANTACAO, usadas: 1 });
  });

  it('shows the codes of A only to the team of A (row level security)', async () => {
    const leitura = (quem: string) =>
      comoApp(quem, (tx) => tx.execute(sql`select id from codigos_implantacao`));
    expect((await leitura(tecnicoA.usuario.id)).rows).toHaveLength(1);
    expect((await leitura(tecnicoB.usuario.id)).rows).toHaveLength(0);
    expect((await leitura(clienteA.usuario.id)).rows).toHaveLength(0);
  });
});
