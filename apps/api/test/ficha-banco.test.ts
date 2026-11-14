// The customer sheet in the database (David, 2026-11-07; migration 0057): rows of the team only, inside the portfolio; the encrypted
// password columns are never readable by the application role; only functions that check the permission read or set them.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { criarAppTeste, usuarioLogado, type AppTeste } from './helpers/app.js';
import {
  comoApp,
  criarCliente,
  criarSetor,
  encerrarConexoes,
  erroDoBanco,
  limparBanco,
  owner,
} from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let gestor: string;
let tecnicoA: string;
let tecnicoB: string;
let tecnicoSemEdicao: string;
let portal: string;
let ativoA: string;
let ativoB: string;

const uuid = (r: { rows: { id?: string; r?: string }[] }) =>
  (r.rows[0]?.id ?? r.rows[0]?.r) as string;

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).usuario.id;
  tecnicoA = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).usuario.id;
  tecnicoB = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [b.id] })).usuario.id;
  tecnicoSemEdicao = (
    await usuarioLogado(t.app, {
      perfis: ['tecnico'],
      carteira: [a.id],
      individuais: [{ permissao: 'editar_ficha_cliente', concedida: false }],
    })
  ).usuario.id;
  portal = (
    await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    })
  ).usuario.id;
  // The rows are made by the owner so each test starts from the same sheet.
  const r1 = await owner.pool.query<{ id: string }>(
    `insert into ficha_ativos (cliente_id, tipo, nome, posicao, senha_cifrada) values ($1, 'roteador', 'Roteador A', 0, 'v1.cifrado-a') returning id`,
    [a.id],
  );
  ativoA = r1.rows[0]!.id;
  const r2 = await owner.pool.query<{ id: string }>(
    `insert into ficha_ativos (cliente_id, tipo, nome, posicao, senha_cifrada) values ($1, 'switch', 'Switch B', 0, 'v1.cifrado-b') returning id`,
    [b.id],
  );
  ativoB = r2.rows[0]!.id;
});

describe('as colunas cifradas', () => {
  it('a aplicação não lê a senha cifrada nem o valor cifrado, nem com SELECT *', async () => {
    for (const consulta of [
      sql`select senha_cifrada from ficha_ativos`,
      sql`select * from ficha_ativos`,
      sql`select valor_cifrado from ficha_campos_extras`,
      sql`select * from ficha_campos_extras`,
    ]) {
      expect(await erroDoBanco(comoApp(gestor, (tx) => tx.execute(consulta)))).toMatch(
        /permission denied/i,
      );
    }
  });

  it('a aplicação não grava a coluna cifrada direto: só pela função', async () => {
    expect(
      await erroDoBanco(
        comoApp(gestor, (tx) =>
          tx.execute(sql`update ficha_ativos set senha_cifrada = 'x' where id = ${ativoA}::uuid`),
        ),
      ),
    ).toMatch(/permission denied/i);
    expect(
      await erroDoBanco(
        comoApp(gestor, (tx) =>
          tx.execute(
            sql`insert into ficha_ativos (cliente_id, tipo, senha_cifrada) values (${a.id}::uuid, 'roteador', 'x')`,
          ),
        ),
      ),
    ).toMatch(/permission denied/i);
  });

  it('o técnico lê a linha e vê só se há senha (tem_senha)', async () => {
    const r = await comoApp(tecnicoA, (tx) =>
      tx.execute<{ nome: string; tem_senha: boolean }>(
        sql`select nome, tem_senha from ficha_ativos where id = ${ativoA}::uuid`,
      ),
    );
    expect(r.rows).toEqual([{ nome: 'Roteador A', tem_senha: true }]);
  });
});

describe('ler e guardar a senha (funções do banco)', () => {
  const ler = (usuario: string, id: string) =>
    comoApp(usuario, (tx) =>
      tx.execute<{ r: string | null }>(sql`select ficha_senha_ler('ativo', ${id}::uuid) as r`),
    );
  const definir = (usuario: string, id: string, cifrado: string | null) =>
    comoApp(usuario, (tx) =>
      tx.execute(sql`select ficha_senha_definir('ativo', ${id}::uuid, ${cifrado})`),
    );

  it('o gestor lê a senha cifrada; o técnico da carteira não', async () => {
    expect((await ler(gestor, ativoA)).rows[0]?.r).toBe('v1.cifrado-a');
    expect(await erroDoBanco(ler(tecnicoA, ativoA))).toMatch(/sem_permissao/);
  });

  it('o gestor guarda e apaga a senha; o técnico e quem não edita não conseguem', async () => {
    await definir(gestor, ativoA, 'v1.nova');
    expect((await ler(gestor, ativoA)).rows[0]?.r).toBe('v1.nova');
    await definir(gestor, ativoA, null);
    expect((await ler(gestor, ativoA)).rows[0]?.r).toBeNull();
    const tem = await owner.pool.query(`select tem_senha from ficha_ativos where id = $1`, [
      ativoA,
    ]);
    expect(tem.rows[0].tem_senha).toBe(false);
    expect(await erroDoBanco(definir(tecnicoA, ativoA, 'v1.x'))).toMatch(/sem_permissao/);
    expect(await erroDoBanco(definir(tecnicoSemEdicao, ativoA, 'v1.x'))).toMatch(/sem_permissao/);
  });

  it('a senha de um item de OUTRO cliente nunca sai nem muda, mesmo com a permissão de ver senhas', async () => {
    const tecnicoComSenhaDeB = (
      await usuarioLogado(t.app, {
        perfis: ['tecnico'],
        carteira: [b.id],
        individuais: [{ permissao: 'ver_senhas_da_ficha', concedida: true }],
      })
    ).usuario.id;
    expect((await ler(tecnicoComSenhaDeB, ativoB)).rows[0]?.r).toBe('v1.cifrado-b');
    // Same permission, but the item is of a customer outside the portfolio: indistinguishable from a missing item.
    expect(await erroDoBanco(ler(tecnicoComSenhaDeB, ativoA))).toMatch(/sem_permissao/);
    expect(await erroDoBanco(definir(tecnicoComSenhaDeB, ativoA, 'v1.x'))).toMatch(/sem_permissao/);
    expect(
      (await owner.pool.query(`select senha_cifrada from ficha_ativos where id = $1`, [ativoA]))
        .rows[0].senha_cifrada,
    ).toBe('v1.cifrado-a');
  });

  it('a lista de senhas do cliente (para exportar) exige a permissão e só traz o cliente pedido', async () => {
    const todas = await comoApp(gestor, (tx) =>
      tx.execute<{ alvo: string; id: string; cifrado: string }>(
        sql`select * from ficha_senhas_do_cliente(${a.id}::uuid)`,
      ),
    );
    expect(todas.rows).toEqual([{ alvo: 'ativo', id: ativoA, cifrado: 'v1.cifrado-a' }]);
    expect(
      await erroDoBanco(
        comoApp(tecnicoA, (tx) =>
          tx.execute(sql`select * from ficha_senhas_do_cliente(${a.id}::uuid)`),
        ),
      ),
    ).toMatch(/sem_permissao/);
  });
});

describe('isolamento entre clientes', () => {
  it('o técnico enxerga e edita só a ficha dos clientes da sua carteira', async () => {
    const vistos = await comoApp(tecnicoA, (tx) =>
      tx.execute<{ id: string }>(sql`select id from ficha_ativos order by nome`),
    );
    expect(vistos.rows.map((x) => x.id)).toEqual([ativoA]);

    const outro = await comoApp(tecnicoB, (tx) =>
      tx.execute<{ id: string }>(sql`select id from ficha_ativos`),
    );
    expect(outro.rows.map((x) => x.id)).toEqual([ativoB]);

    // Inserting for a customer outside the portfolio is refused by the row level security.
    expect(
      await erroDoBanco(
        comoApp(tecnicoA, (tx) =>
          tx.execute(
            sql`insert into ficha_ativos (cliente_id, tipo, nome, posicao) values (${b.id}::uuid, 'roteador', 'x', 0)`,
          ),
        ),
      ),
    ).toMatch(/row-level security/i);
    // Changing or erasing a row of another customer touches nothing.
    const mudou = await comoApp(tecnicoA, (tx) =>
      tx.execute(sql`update ficha_ativos set nome = 'invadido' where id = ${ativoB}::uuid`),
    );
    expect(mudou.rowCount).toBe(0);
    const apagou = await comoApp(tecnicoA, (tx) =>
      tx.execute(sql`delete from ficha_ativos where id = ${ativoB}::uuid`),
    );
    expect(apagou.rowCount).toBe(0);
  });

  it('quem não tem a permissão de editar lê, mas não grava', async () => {
    const r = await comoApp(tecnicoSemEdicao, (tx) =>
      tx.execute<{ id: string }>(sql`select id from ficha_ativos`),
    );
    expect(r.rows.map((x) => x.id)).toEqual([ativoA]);
    expect(
      await erroDoBanco(
        comoApp(tecnicoSemEdicao, (tx) =>
          tx.execute(
            sql`insert into ficha_ativos (cliente_id, tipo, nome, posicao) values (${a.id}::uuid, 'roteador', 'x', 0)`,
          ),
        ),
      ),
    ).toMatch(/row-level security/i);
  });

  it('o usuário do portal do cliente não vê nada da ficha, nem do próprio cliente', async () => {
    for (const tabela of [
      'ficha_cliente',
      'ficha_contatos',
      'ficha_ativos',
      'ficha_campos_extras',
    ]) {
      const r = await comoApp(portal, (tx) =>
        tx.execute(sql.raw(`select count(*)::int as n from ${tabela}`)),
      );
      expect((r.rows[0] as { n: number }).n).toBe(0);
    }
    expect(
      await erroDoBanco(
        comoApp(portal, (tx) => tx.execute(sql`select ficha_senha_ler('ativo', ${ativoA}::uuid)`)),
      ),
    ).toMatch(/sem_permissao/);
  });
});

describe('regras das linhas', () => {
  it('o campo extra aponta para um só alvo, do mesmo cliente, e o secreto não guarda valor aberto', async () => {
    const contatoA = uuid(
      await owner.pool.query<{ id: string }>(
        `insert into ficha_contatos (cliente_id, funcao, posicao) values ($1, 'Dono', 0) returning id`,
        [a.id],
      ),
    );
    const contatoB = uuid(
      await owner.pool.query<{ id: string }>(
        `insert into ficha_contatos (cliente_id, funcao, posicao) values ($1, 'Dono', 0) returning id`,
        [b.id],
      ),
    );
    const inserir = (sqlTexto: string, params: unknown[]) =>
      erroDoBanco(owner.pool.query(sqlTexto, params));
    const base = `insert into ficha_campos_extras (cliente_id, escopo, contato_id, ativo_id, rotulo, secreto, valor, valor_cifrado, posicao)`;
    // Right ones.
    await owner.pool.query(`${base} values ($1, 'geral', null, null, 'x', false, 'v', null, 0)`, [
      a.id,
    ]);
    await owner.pool.query(`${base} values ($1, 'contato', $2, null, 'x', false, 'v', null, 1)`, [
      a.id,
      contatoA,
    ]);
    await owner.pool.query(`${base} values ($1, 'ativo', null, $2, 'x', true, null, 'v1.c', 2)`, [
      a.id,
      ativoA,
    ]);
    // Wrong: scope without its target, two targets, a target of another customer, a secret with an open value.
    expect(
      await inserir(`${base} values ($1, 'contato', null, null, 'x', false, 'v', null, 3)`, [a.id]),
    ).toMatch(/check/i);
    expect(
      await inserir(`${base} values ($1, 'geral', $2, null, 'x', false, 'v', null, 3)`, [
        a.id,
        contatoA,
      ]),
    ).toMatch(/check/i);
    expect(
      await inserir(`${base} values ($1, 'contato', $2, $3, 'x', false, 'v', null, 3)`, [
        a.id,
        contatoA,
        ativoA,
      ]),
    ).toMatch(/check/i);
    expect(
      await inserir(`${base} values ($1, 'contato', $2, null, 'x', false, 'v', null, 3)`, [
        a.id,
        contatoB,
      ]),
    ).toMatch(/foreign key/i);
    expect(
      await inserir(`${base} values ($1, 'geral', null, null, 'x', true, 'aberto', 'v1.c', 3)`, [
        a.id,
      ]),
    ).toMatch(/check/i);
    expect(
      await inserir(`${base} values ($1, 'geral', null, null, 'x', false, 'v', 'v1.c', 3)`, [a.id]),
    ).toMatch(/check/i);
  });

  it('apagar um ativo apaga os campos extras dele', async () => {
    await owner.pool.query(
      `insert into ficha_campos_extras (cliente_id, escopo, ativo_id, rotulo, valor, posicao) values ($1, 'ativo', $2, 'Porta', '8443', 0)`,
      [a.id, ativoA],
    );
    await comoApp(gestor, (tx) =>
      tx.execute(sql`delete from ficha_ativos where id = ${ativoA}::uuid`),
    );
    const r = await owner.pool.query(`select count(*)::int as n from ficha_campos_extras`);
    expect(r.rows[0].n).toBe(0);
  });

  it('as permissões novas estão semeadas e o limite de texto vale', async () => {
    const p = await owner.pool.query(
      `select codigo from permissoes where codigo in ('editar_ficha_cliente', 'ver_senhas_da_ficha') order by codigo`,
    );
    expect(p.rows.map((x) => x.codigo)).toEqual(['editar_ficha_cliente', 'ver_senhas_da_ficha']);
    expect(
      await erroDoBanco(
        owner.pool.query(
          `insert into ficha_contatos (cliente_id, funcao, posicao) values ($1, $2, 0)`,
          [a.id, 'x'.repeat(301)],
        ),
      ),
    ).toMatch(/check/i);
  });
});

describe('o local do equipamento (mapa de rede)', () => {
  const guardar = (usuario: string, id: string, unidade: string | null, setor: string | null) =>
    comoApp(usuario, (tx) =>
      tx.execute(
        sql`update ficha_ativos set unidade_id = ${unidade}::uuid, setor_id = ${setor}::uuid where id = ${id}::uuid`,
      ),
    );

  it('o técnico da carteira põe o equipamento numa unidade e num setor do MESMO cliente', async () => {
    const setor = await criarSetor(a, 'Recepção');
    await guardar(tecnicoA, ativoA, a.unidadeId, setor.id);
    const r = await owner.pool.query(
      `select unidade_id, setor_id from ficha_ativos where id = $1`,
      [ativoA],
    );
    expect(r.rows[0]).toEqual({ unidade_id: a.unidadeId, setor_id: setor.id });
  });

  it('unidade de OUTRO cliente é recusada pelo banco (chave composta)', async () => {
    expect(await erroDoBanco(guardar(gestor, ativoA, b.unidadeId, null))).toMatch(/foreign key/i);
  });

  it('setor de outra unidade ou de outro cliente é recusado, e setor sem unidade também', async () => {
    const setorDoB = await criarSetor(b, 'Sala do B');
    expect(await erroDoBanco(guardar(gestor, ativoA, a.unidadeId, setorDoB.id))).toMatch(
      /foreign key/i,
    );
    const setorDoA = await criarSetor(a, 'Recepção');
    expect(await erroDoBanco(guardar(gestor, ativoA, null, setorDoA.id))).toMatch(/check/i);
  });

  it('a senha cifrada continua fora do alcance da aplicação com as colunas novas', async () => {
    expect(
      await erroDoBanco(comoApp(gestor, (tx) => tx.execute(sql`select * from ficha_ativos`))),
    ).toMatch(/permission denied/i);
    const r = await comoApp(gestor, (tx) =>
      tx.execute<{ unidade_id: string | null }>(
        sql`select id, unidade_id, setor_id from ficha_ativos limit 1`,
      ),
    );
    expect(r.rows).toHaveLength(1);
  });
});
