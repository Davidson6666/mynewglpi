// The upgrade quotes at the database (2026-11-05, migration 0047): only the team with `fazer_orcamentos`, and only for customers the
// person sees (a technician only those of the carteira); the customer portal never; a quote is numbered per customer; an item can only
// point to a machine of the same customer; once the quote leaves the draft, nothing but its status changes; nothing is ever deleted
// but the items of a draft.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { criarAppTeste, usuarioLogado, type AppTeste } from './helpers/app.js';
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
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let gestorId: string;

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Hospital B');
  gestorId = (await usuarioLogado(t.app, { perfis: ['gestor'] })).usuario.id;
});

/** Creates a quote as `usuarioId`, numbered by the database, and returns its id. */
const criar = (usuarioId: string, clienteId: string) =>
  comoApp(usuarioId, async (tx) => {
    const r = await tx.execute<{ id: string }>(sql`
      insert into orcamentos (cliente_id, numero, validade_ate, criado_por_id)
      values (${clienteId}, orcamento_proximo_numero(${clienteId}::uuid), current_date + 15, ${usuarioId})
      returning id`);
    return r.rows[0]!.id;
  });
const item = (
  usuarioId: string,
  orcamentoId: string,
  clienteId: string,
  maquinaId: string | null = null,
) =>
  comoApp(usuarioId, (tx) =>
    tx.execute(sql`insert into orcamento_itens (orcamento_id, cliente_id, maquina_id, posicao, descricao, quantidade, valor_unitario_centavos)
      values (${orcamentoId}, ${clienteId}, ${maquinaId}, 1, 'SSD 240 GB', 1, 19990)`),
  );
const visiveis = (usuarioId: string) =>
  comoApp(usuarioId, async (tx) => (await tx.execute(sql`select id from orcamentos`)).rows);

describe('quem faz e quem vê orçamentos', () => {
  it('o gestor cria e vê; os números são 1, 2, 3 por cliente', async () => {
    await criar(gestorId, a.id);
    await criar(gestorId, a.id);
    await criar(gestorId, b.id);
    const nums = (
      await owner.pool.query(
        'select cliente_id, numero from orcamentos order by cliente_id, numero',
      )
    ).rows;
    expect(nums.filter((r) => r.cliente_id === a.id).map((r) => r.numero)).toEqual([1, 2]);
    expect(nums.filter((r) => r.cliente_id === b.id).map((r) => r.numero)).toEqual([1]);
    expect(await visiveis(gestorId)).toHaveLength(3);
  });

  it('o técnico só faz e só vê orçamentos dos clientes da carteira', async () => {
    const tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).usuario
      .id;
    await criar(tecnico, a.id);
    expect(await erroDoBanco(criar(tecnico, b.id))).toMatch(
      /sem_permissao|row-level security|violates/,
    );
    await criar(gestorId, b.id);
    const vistos = await visiveis(tecnico);
    expect(vistos).toHaveLength(1);
  });

  it('sem a permissão, nada; o cliente do portal nunca vê', async () => {
    const id = await criar(gestorId, a.id);
    const sem = (
      await usuarioLogado(t.app, {
        perfis: ['tecnico'],
        carteira: [a.id],
        individuais: [{ permissao: 'fazer_orcamentos', concedida: false }],
      })
    ).usuario.id;
    expect(await visiveis(sem)).toHaveLength(0);
    expect(await erroDoBanco(criar(sem, a.id))).toBeTruthy();
    const portal = (
      await usuarioLogado(t.app, { perfis: ['cliente'], tipo: 'cliente', clientes: [a.id] })
    ).usuario.id;
    expect(await visiveis(portal)).toHaveLength(0);
    expect(
      await comoApp(
        portal,
        async (tx) =>
          (await tx.execute(sql`select 1 from orcamento_itens where orcamento_id = ${id}`)).rows,
      ),
    ).toHaveLength(0);
  });
});

describe('regras da tabela', () => {
  it('um item só aponta para máquina do mesmo cliente', async () => {
    const id = await criar(gestorId, a.id);
    const mA = await criarMaquina(a, { nome: 'PC-A' });
    const mB = await criarMaquina(b, { nome: 'PC-B' });
    await item(gestorId, id, a.id, mA.id);
    expect(await erroDoBanco(item(gestorId, id, a.id, mB.id))).toMatch(/foreign key|violates/);
    // Nor can an item claim another customer to get around it.
    expect(await erroDoBanco(item(gestorId, id, b.id, mB.id))).toBeTruthy();
  });

  it('fora do rascunho só o status muda: itens e campos ficam travados', async () => {
    const id = await criar(gestorId, a.id);
    await item(gestorId, id, a.id);
    await comoApp(gestorId, (tx) =>
      tx.execute(sql`update orcamentos set status = 'enviado' where id = ${id}`),
    );
    expect(await erroDoBanco(item(gestorId, id, a.id))).toMatch(/orcamento_fechado/);
    expect(
      await erroDoBanco(
        comoApp(gestorId, (tx) =>
          tx.execute(sql`update orcamentos set observacoes = 'x' where id = ${id}`),
        ),
      ),
    ).toMatch(/orcamento_fechado/);
    expect(
      await erroDoBanco(
        comoApp(gestorId, (tx) =>
          tx.execute(sql`delete from orcamento_itens where orcamento_id = ${id}`),
        ),
      ),
    ).toMatch(/orcamento_fechado/);
    await comoApp(gestorId, (tx) =>
      tx.execute(sql`update orcamentos set status = 'aprovado' where id = ${id}`),
    );
    expect(
      (await owner.pool.query('select status from orcamentos where id = $1', [id])).rows[0].status,
    ).toBe('aprovado');
  });

  it('a aplicação não apaga orçamento', async () => {
    const id = await criar(gestorId, a.id);
    expect(
      await erroDoBanco(
        comoApp(gestorId, (tx) => tx.execute(sql`delete from orcamentos where id = ${id}`)),
      ),
    ).toMatch(/permission denied|permissão negada/);
  });
});
