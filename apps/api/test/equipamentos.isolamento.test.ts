// MANDATORY isolation tests for the equipment ledger (stage 6): only the team reads or writes it, only for the customers it sees; nothing
// is deleted and nothing but the single closing update changes a row, not even for the owner of the tables.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ORIGEM, criarAppTeste, get, usuarioLogado, type AppTeste } from './helpers/app.js';
import {
  comoApp,
  criarChamado,
  criarCliente,
  criarUsuario,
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

let a: Awaited<ReturnType<typeof criarCliente>>;
let b: Awaited<ReturnType<typeof criarCliente>>;
let chamadoA: Awaited<ReturnType<typeof criarChamado>>;
let chamadoB: Awaited<ReturnType<typeof criarChamado>>;
let recebedor: Awaited<ReturnType<typeof criarUsuario>>;
const ids: Record<string, string> = {};

async function entrar(nome: string, c: typeof a, ch: typeof chamadoA) {
  const r = await owner.pool.query<{ id: string }>(
    `insert into equipamentos_emprestimo (cliente_id, chamado_id, descricao, entregue_por, recebido_por_id)
     values ($1, $2, $3, 'Fulano', $4) returning id`,
    [c.id, ch.id, nome, recebedor.id],
  );
  ids[nome] = r.rows[0]!.id;
}

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  chamadoA = await criarChamado(a);
  chamadoB = await criarChamado(b);
  recebedor = await criarUsuario({ perfis: ['gestor'] });
  await entrar('Equipamento do A', a, chamadoA);
  await entrar('Equipamento do B', b, chamadoB);
});

const descricoes = (usuarioId: string) =>
  comoApp(usuarioId, async (tx) =>
    (
      await tx.execute<{ descricao: string }>(
        sql`select descricao from equipamentos_emprestimo order by descricao`,
      )
    ).rows.map((r) => r.descricao),
  );

describe('quem lê', () => {
  it('o técnico lê só os equipamentos dos clientes da carteira; sem carteira, nenhum; o gestor, todos', async () => {
    const doA = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    expect(await descricoes(doA.id)).toEqual(['Equipamento do A']);
    const sem = await criarUsuario({ perfis: ['tecnico'] });
    expect(await descricoes(sem.id)).toEqual([]);
    expect(await descricoes(recebedor.id)).toEqual(['Equipamento do A', 'Equipamento do B']);
  });

  it('o usuário do cliente não lê nada, nem dos próprios equipamentos; nem pela API', async () => {
    const c = await criarUsuario({
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    expect(await descricoes(c.id)).toEqual([]);
    const login = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    const r = await get(t.app, `/api/chamados/${chamadoA.id}/equipamentos`, login.cookies);
    expect(r.statusCode).toBe(404);
    expect(r.body).not.toContain('Equipamento do A');
  });

  it('um técnico não registra entrada nem saída de um cliente fora da carteira, e o cliente não registra nada', async () => {
    const doA = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] });
    const saidaFora = await t.app.inject({
      method: 'POST',
      url: `/api/equipamentos/${ids['Equipamento do B']}/saida`,
      cookies: doA.cookies,
      headers: { origin: ORIGEM },
      payload: { devolvidoA: 'Alguém', motivo: 'Tentativa' },
    });
    expect(saidaFora.statusCode).toBe(404);
    const entradaFora = await t.app.inject({
      method: 'POST',
      url: `/api/chamados/${chamadoB.id}/equipamentos`,
      cookies: doA.cookies,
      headers: { origin: ORIGEM },
      payload: { descricao: 'Intruso', entreguePor: 'Alguém' },
    });
    expect(entradaFora.statusCode).toBe(404);
    const cliente = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    const c = await t.app.inject({
      method: 'POST',
      url: `/api/chamados/${chamadoA.id}/equipamentos`,
      cookies: cliente.cookies,
      headers: { origin: ORIGEM },
      payload: { descricao: 'Do cliente', entreguePor: 'Cliente' },
    });
    expect(c.statusCode).toBe(404);
    const linhas = (
      await owner.pool.query(`select descricao, saida_em from equipamentos_emprestimo`)
    ).rows;
    expect(linhas).toHaveLength(2);
    expect(linhas.every((l) => l.saida_em === null)).toBe(true);
  });
});

describe('nada se apaga e nada se reescreve', () => {
  it('ninguém apaga uma linha (nem o técnico, nem o gestor, nem o dono das tabelas)', async () => {
    for (const perfil of ['tecnico', 'gestor', 'admin'] as const) {
      const u = await criarUsuario({ perfis: [perfil] });
      expect(
        await erroDoBanco(
          comoApp(u.id, (tx) => tx.execute(sql`delete from equipamentos_emprestimo`)),
        ),
        perfil,
      ).toMatch(/permission denied/i);
    }
    expect(await erroDoBanco(owner.pool.query(`delete from equipamentos_emprestimo`))).toContain(
      'equipamento_imutavel',
    );
    expect((await owner.pool.query(`select 1 from equipamentos_emprestimo`)).rows).toHaveLength(2);
  });

  it('só a saída muda uma linha: o aplicativo não consegue mexer em descrição, cliente, chamado nem quem recebeu', async () => {
    const u = await criarUsuario({ perfis: ['gestor'] });
    for (const coluna of [
      'descricao',
      'entregue_por',
      'cliente_id',
      'chamado_id',
      'recebido_por_id',
      'entrada_em',
    ]) {
      expect(
        await erroDoBanco(
          comoApp(u.id, (tx) =>
            tx.execute(sql.raw(`update equipamentos_emprestimo set ${coluna} = ${coluna}`)),
          ),
        ),
        coluna,
      ).toMatch(/permission denied/i);
    }
    // Even the owner cannot rewrite a piece after the exit, nor change the entry data in a "closing".
    await comoApp(u.id, (tx) =>
      tx.execute(sql`update equipamentos_emprestimo
                     set saida_em = now(), devolvido_a = 'Fulano', devolvido_por_id = ${u.id}, motivo_da_saida = 'Consertado'
                     where id = ${ids['Equipamento do A']!}`),
    );
    expect(
      await erroDoBanco(
        owner.pool.query(`update equipamentos_emprestimo set devolvido_a = 'Outro' where id = $1`, [
          ids['Equipamento do A']!,
        ]),
      ),
    ).toContain('equipamento_ja_devolvido');
    expect(
      await erroDoBanco(
        owner.pool.query(`update equipamentos_emprestimo set descricao = 'Trocada' where id = $1`, [
          ids['Equipamento do B']!,
        ]),
      ),
    ).toContain('equipamento_imutavel');
  });
});
