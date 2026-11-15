// The price table and the memory kind of a machine, at the database (2026-11-15, migration 0064; docs/superpowers/specs/2026-11-14-relatorio-da-maquina-design.md):
// the prices are written only by a function that checks the permission and the values; the memory kind that a technician types belongs to ONE
// machine of a customer the technician sees; both are read only by the team.
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  comoApp,
  criarCliente,
  criarMaquina,
  criarUsuario,
  encerrarConexoes,
  erroDoBanco,
  limparBanco,
  owner,
} from './helpers/db.js';

afterAll(encerrarConexoes);

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let gestor: { id: string };
let tecnicoA: { id: string };
let tecnicoB: { id: string };
let semOrcamento: { id: string };

beforeEach(async () => {
  await limparBanco();
  await owner.pool.query('delete from precos_de_referencia');
  a = await criarCliente('Hospital A');
  b = await criarCliente('Escritório B');
  gestor = await criarUsuario({ perfis: ['gestor'] });
  tecnicoA = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
  tecnicoB = await criarUsuario({ perfis: ['tecnico'], carteira: [b.id] });
  semOrcamento = await criarUsuario({
    perfis: ['tecnico'],
    carteira: [a.id],
    individuais: [{ permissao: 'fazer_orcamentos', concedida: false }],
  });
});

const definirPreco = (
  id: string,
  chave: string,
  min: number,
  med: number,
  max: number,
  lojas = 3,
) =>
  comoApp(id, (tx) =>
    tx.execute(
      sql`select preco_de_referencia_definir(${chave}, ${min}::integer, ${med}::integer, ${max}::integer, ${lojas}::integer)`,
    ),
  );
const precos = async () =>
  (
    await owner.pool.query(
      'select chave, minimo_centavos, mediano_centavos, maximo_centavos, lojas, fonte from precos_de_referencia order by chave',
    )
  ).rows as {
    chave: string;
    minimo_centavos: number;
    mediano_centavos: number;
    maximo_centavos: number;
    lojas: number;
    fonte: string;
  }[];

describe('os preços de referência', () => {
  it('quem faz orçamentos preenche; fica com a fonte "manual" e na auditoria, sem valores', async () => {
    await definirPreco(tecnicoA.id, 'ssd_480gb', 18000, 22000, 28000, 5);
    await definirPreco(gestor.id, 'ram_8gb_ddr4', 12000, 15000, 19000);
    expect(await precos()).toEqual([
      {
        chave: 'ram_8gb_ddr4',
        minimo_centavos: 12000,
        mediano_centavos: 15000,
        maximo_centavos: 19000,
        lojas: 3,
        fonte: 'manual',
      },
      {
        chave: 'ssd_480gb',
        minimo_centavos: 18000,
        mediano_centavos: 22000,
        maximo_centavos: 28000,
        lojas: 5,
        fonte: 'manual',
      },
    ]);
    const aud = (
      await owner.pool.query(
        `select detalhes from auditoria where acao = 'preco_de_referencia_alterado'`,
      )
    ).rows;
    expect(aud).toHaveLength(2);
    for (const l of aud) expect(l.detalhes).toBeNull();
  });

  it('preencher de novo troca o valor; apagar tira a linha', async () => {
    await definirPreco(gestor.id, 'ssd_480gb', 18000, 22000, 28000);
    await definirPreco(gestor.id, 'ssd_480gb', 19000, 23000, 29000);
    expect((await precos())[0]).toMatchObject({ mediano_centavos: 23000 });
    await comoApp(gestor.id, (tx) =>
      tx.execute(sql`select preco_de_referencia_apagar('ssd_480gb')`),
    );
    expect(await precos()).toEqual([]);
  });

  it('chave no formato (a lista de peças é conferida pela API), valores em centavos coerentes (mínimo, mediano e máximo em ordem) e lojas de 0 a 999', async () => {
    for (const ruim of ['Chave Ruim', '', 'a', 'ssd-480gb', 'X'.repeat(61)]) {
      expect(await erroDoBanco(definirPreco(gestor.id, ruim, 1, 2, 3)), ruim).toMatch(
        /acao_invalida/,
      );
    }
    expect(await erroDoBanco(definirPreco(gestor.id, 'ssd_480gb', 30000, 20000, 40000))).toMatch(
      /acao_invalida/,
    );
    expect(await erroDoBanco(definirPreco(gestor.id, 'ssd_480gb', -1, 2, 3))).toMatch(
      /acao_invalida/,
    );
    expect(await erroDoBanco(definirPreco(gestor.id, 'ssd_480gb', 1, 2, 3, 1000))).toMatch(
      /acao_invalida/,
    );
    expect(await erroDoBanco(definirPreco(gestor.id, 'ssd_480gb', 1, 2, 100_000_001))).toMatch(
      /acao_invalida/,
    );
    expect(await precos()).toEqual([]);
  });

  it('sem a permissão e usuário do portal são recusados', async () => {
    expect(await erroDoBanco(definirPreco(semOrcamento.id, 'ssd_480gb', 1, 2, 3))).toMatch(
      /sem_permissao/,
    );
    const portal = await criarUsuario({ perfis: ['cliente'], clientes: [a.id] });
    expect(await erroDoBanco(definirPreco(portal.id, 'ssd_480gb', 1, 2, 3))).toMatch(
      /sem_permissao/,
    );
    expect(await precos()).toEqual([]);
  });

  it('a equipe lê, o portal não; a aplicação não escreve direto', async () => {
    await definirPreco(gestor.id, 'ssd_480gb', 18000, 22000, 28000);
    const portal = await criarUsuario({ perfis: ['cliente'], clientes: [a.id] });
    expect(
      (await comoApp(tecnicoB.id, (tx) => tx.execute(sql`select 1 from precos_de_referencia`)))
        .rows,
    ).toHaveLength(1);
    expect(
      (await comoApp(portal.id, (tx) => tx.execute(sql`select 1 from precos_de_referencia`))).rows,
    ).toHaveLength(0);
    for (const comando of [
      sql`insert into precos_de_referencia (chave, minimo_centavos, mediano_centavos, maximo_centavos) values ('ssd_480gb', 1, 2, 3)`,
      sql`update precos_de_referencia set mediano_centavos = 1`,
      sql`delete from precos_de_referencia`,
    ]) {
      expect(await erroDoBanco(comoApp(gestor.id, (tx) => tx.execute(comando)))).toMatch(
        /permission denied|row-level security/,
      );
    }
  });
});

describe('o tipo de memória que o técnico informa', () => {
  const definirMemoria = (id: string, maquinaId: string, tipo: string | null) =>
    comoApp(id, (tx) =>
      tx.execute(sql`select maquina_memoria_definir(${maquinaId}::uuid, ${tipo}::text)`),
    );
  const linhas = async () =>
    (await owner.pool.query('select maquina_id, cliente_id, tipo from maquina_memoria_manual'))
      .rows as { maquina_id: string; cliente_id: string; tipo: string }[];

  it('o técnico da carteira informa DDR3, DDR4 ou DDR5; trocar sobrescreve; null tira', async () => {
    const m = await criarMaquina(a);
    await definirMemoria(tecnicoA.id, m.id, 'DDR3');
    await definirMemoria(tecnicoA.id, m.id, 'DDR4');
    expect(await linhas()).toEqual([{ maquina_id: m.id, cliente_id: a.id, tipo: 'DDR4' }]);
    await definirMemoria(tecnicoA.id, m.id, null);
    expect(await linhas()).toEqual([]);
    expect(
      (
        await owner.pool.query(
          `select 1 from auditoria where acao = 'memoria_da_maquina_alterada' and cliente_id = $1`,
          [a.id],
        )
      ).rows,
    ).toHaveLength(3);
  });

  it('só os três tipos da lista', async () => {
    const m = await criarMaquina(a);
    for (const ruim of ['DDR2', 'ddr4', '', 'LPDDR4']) {
      expect(await erroDoBanco(definirMemoria(gestor.id, m.id, ruim)), ruim).toMatch(
        /acao_invalida/,
      );
    }
  });

  it('máquina de cliente fora da carteira, e quem não edita máquinas, são recusados', async () => {
    const m = await criarMaquina(a);
    expect(await erroDoBanco(definirMemoria(tecnicoB.id, m.id, 'DDR4'))).toMatch(/sem_permissao/);
    const semEdicao = await criarUsuario({
      perfis: ['tecnico'],
      carteira: [a.id],
      individuais: [{ permissao: 'editar_maquinas', concedida: false }],
    });
    expect(await erroDoBanco(definirMemoria(semEdicao.id, m.id, 'DDR4'))).toMatch(/sem_permissao/);
    expect(await linhas()).toEqual([]);
  });

  it('a equipe lê só o do cliente que enxerga; a chave composta impede ligar a máquina de outro cliente', async () => {
    const m = await criarMaquina(a);
    await definirMemoria(gestor.id, m.id, 'DDR4');
    const ler = (id: string) =>
      comoApp(id, (tx) => tx.execute(sql`select 1 from maquina_memoria_manual`));
    expect((await ler(tecnicoA.id)).rows).toHaveLength(1);
    expect((await ler(tecnicoB.id)).rows).toHaveLength(0);
    const dele = await criarMaquina(b);
    await expect(
      owner.pool.query(
        `insert into maquina_memoria_manual (maquina_id, cliente_id, tipo) values ($1, $2, 'DDR4')`,
        [dele.id, a.id],
      ),
    ).rejects.toThrow(/foreign key/);
  });
});
