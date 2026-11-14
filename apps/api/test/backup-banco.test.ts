// The backup the team expects of a machine, at the database (2026-11-14, migration 0062; docs/superpowers/specs/2026-11-14-status-de-backup-design.md):
// one choice per customer and one per machine at most, written only through a function that checks the permission and the portfolio, always
// inside the same customer, read only by the team of that customer.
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
let tecnico: { id: string };
let semPermissao: { id: string };
let tecnicoB: { id: string };

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Escritório B');
  gestor = await criarUsuario({ perfis: ['gestor'] });
  tecnico = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
  semPermissao = await criarUsuario({
    perfis: ['tecnico'],
    carteira: [a.id],
    individuais: [{ permissao: 'editar_maquinas', concedida: false }],
  });
  tecnicoB = await criarUsuario({ perfis: ['tecnico'], carteira: [b.id] });
});

const definir = (
  usuarioId: string,
  clienteId: string,
  maquinaId: string | null,
  programa: string | null,
  dias = 3,
) =>
  comoApp(usuarioId, (tx) =>
    tx.execute(
      sql`select backup_esperado_definir(${clienteId}::uuid, ${maquinaId}::uuid, ${programa}::text, ${dias}::integer)`,
    ),
  );
const linhas = async () =>
  (
    await owner.pool.query(
      'select cliente_id, maquina_id, programa, dias_maximos from backup_esperado order by programa',
    )
  ).rows as {
    cliente_id: string;
    maquina_id: string | null;
    programa: string;
    dias_maximos: number;
  }[];

describe('escolher o backup esperado', () => {
  it('quem cadastra máquinas escolhe o do cliente e o da máquina, com prazo; fica na auditoria sem dados da máquina', async () => {
    const m = await criarMaquina(a);
    await definir(tecnico.id, a.id, null, 'windows', 5);
    await definir(tecnico.id, a.id, m.id, 'veeam', 2);
    expect(await linhas()).toEqual([
      { cliente_id: a.id, maquina_id: m.id, programa: 'veeam', dias_maximos: 2 },
      { cliente_id: a.id, maquina_id: null, programa: 'windows', dias_maximos: 5 },
    ]);
    const aud = (
      await owner.pool.query(
        `select usuario_id, cliente_id, entidade_id, detalhes from auditoria where acao = 'backup_esperado_alterado'`,
      )
    ).rows;
    expect(aud).toHaveLength(2);
    for (const l of aud) expect(l.detalhes).toBeNull();
  });

  it('escolher de novo troca a escolha (uma só por cliente e por máquina); null tira', async () => {
    const m = await criarMaquina(a);
    await definir(gestor.id, a.id, m.id, 'veeam');
    await definir(gestor.id, a.id, m.id, 'acronis', 7);
    await definir(gestor.id, a.id, null, 'windows');
    await definir(gestor.id, a.id, null, 'nenhum');
    expect(await linhas()).toEqual([
      { cliente_id: a.id, maquina_id: m.id, programa: 'acronis', dias_maximos: 7 },
      { cliente_id: a.id, maquina_id: null, programa: 'nenhum', dias_maximos: 3 },
    ]);
    await definir(gestor.id, a.id, m.id, null);
    await definir(gestor.id, a.id, null, null);
    expect(await linhas()).toEqual([]);
  });

  it('só opção da lista e prazo de 1 a 30 dias', async () => {
    const m = await criarMaquina(a);
    for (const programa of ['outro', 'Veeam', '']) {
      expect(await erroDoBanco(definir(gestor.id, a.id, m.id, programa)), programa).toMatch(
        /acao_invalida/,
      );
    }
    for (const dias of [0, 31, -1]) {
      expect(
        await erroDoBanco(definir(gestor.id, a.id, m.id, 'veeam', dias)),
        String(dias),
      ).toMatch(/acao_invalida/);
    }
    expect(await linhas()).toEqual([]);
  });
});

describe('quem pode e o isolamento entre clientes', () => {
  it('sem a permissão, fora da carteira e usuário do portal são recusados', async () => {
    const m = await criarMaquina(a);
    expect(await erroDoBanco(definir(semPermissao.id, a.id, m.id, 'veeam'))).toMatch(
      /sem_permissao/,
    );
    expect(await erroDoBanco(definir(tecnicoB.id, a.id, m.id, 'veeam'))).toMatch(/sem_permissao/);
    expect(await erroDoBanco(definir(tecnicoB.id, a.id, null, 'veeam'))).toMatch(/sem_permissao/);
    const portal = await criarUsuario({ perfis: ['cliente'], clientes: [a.id] });
    expect(await erroDoBanco(definir(portal.id, a.id, m.id, 'veeam'))).toMatch(/sem_permissao/);
    expect(await linhas()).toEqual([]);
  });

  it('a máquina é do mesmo cliente: máquina de outro cliente é recusada', async () => {
    const dele = await criarMaquina(b);
    expect(await erroDoBanco(definir(gestor.id, a.id, dele.id, 'veeam'))).toMatch(/nao_encontrado/);
    expect(await linhas()).toEqual([]);
  });

  it('a equipe lê só o que é do cliente que enxerga; o portal não lê nada; a aplicação não escreve direto', async () => {
    const m = await criarMaquina(a);
    await definir(gestor.id, a.id, m.id, 'veeam');
    expect(
      (await comoApp(tecnico.id, (tx) => tx.execute(sql`select 1 from backup_esperado`))).rows,
    ).toHaveLength(1);
    expect(
      (await comoApp(tecnicoB.id, (tx) => tx.execute(sql`select 1 from backup_esperado`))).rows,
    ).toHaveLength(0);
    const portal = await criarUsuario({ perfis: ['cliente'], clientes: [a.id] });
    expect(
      (await comoApp(portal.id, (tx) => tx.execute(sql`select 1 from backup_esperado`))).rows,
    ).toHaveLength(0);
    for (const comando of [
      sql`insert into backup_esperado (cliente_id, programa) values (${a.id}::uuid, 'veeam')`,
      sql`update backup_esperado set programa = 'acronis'`,
      sql`delete from backup_esperado`,
    ]) {
      expect(await erroDoBanco(comoApp(gestor.id, (tx) => tx.execute(comando)))).toMatch(
        /permission denied|row-level security/,
      );
    }
  });

  it('a chave composta impede ligar uma máquina a outro cliente mesmo escrevendo como dono', async () => {
    const dele = await criarMaquina(b);
    await expect(
      owner.pool.query(
        `insert into backup_esperado (cliente_id, maquina_id, programa) values ($1, $2, 'veeam')`,
        [a.id, dele.id],
      ),
    ).rejects.toThrow(/foreign key/);
  });
});
