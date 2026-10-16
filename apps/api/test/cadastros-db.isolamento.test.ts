// MANDATORY isolation tests for the stage 2 tables, through the glpi_app role (RLS).
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  clientes,
  contratos,
  eventosMaquina,
  maquinaTags,
  maquinas,
  setores,
  tags,
  unidades,
} from '../src/db/schema.js';
import {
  comoApp,
  criarCliente,
  criarMaquina,
  criarSetor,
  criarUsuario,
  encerrarConexoes,
  limparBanco,
  owner,
} from './helpers/db.js';

afterAll(encerrarConexoes);

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;

async function popular(c: Cliente) {
  const setor = await criarSetor(c);
  const maquina = await criarMaquina(c, { setorId: setor.id, anydeskId: '123456789' });
  await owner.db
    .insert(contratos)
    .values({ clienteId: c.id, tipo: 'mensal', inicio: '2026-01-01' });
  const [tag] = await owner.db
    .insert(tags)
    .values({ clienteId: c.id, nome: 'Financeiro' })
    .returning();
  await owner.db
    .insert(maquinaTags)
    .values({ maquinaId: maquina.id, tagId: tag!.id, clienteId: c.id });
  return { setor, maquina };
}

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  await popular(a);
  await popular(b);
});

const TABELAS = { setores, contratos, maquinas, tags, maquinaTags, eventosMaquina } as const;

async function clientesVistos(usuarioId: string) {
  const r: Record<string, string[]> = {};
  for (const [nome, tabela] of Object.entries(TABELAS)) {
    const linhas = await comoApp(usuarioId, (tx) =>
      tx.select({ c: tabela.clienteId }).from(tabela),
    );
    r[nome] = [...new Set(linhas.map((l) => l.c))].sort();
  }
  return r;
}

describe('technician portfolio (criterion 1, database level)', () => {
  it('sees only portfolio customers in every new table', async () => {
    const t = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    for (const [tabela, vistos] of Object.entries(await clientesVistos(t.id))) {
      expect(vistos, tabela).toEqual([a.id]);
    }
  });

  it('cannot read a machine of another customer by id', async () => {
    const t = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    const [mb] = await owner.db.select().from(maquinas).where(eq(maquinas.clienteId, b.id));
    const r = await comoApp(t.id, (tx) =>
      tx.select().from(maquinas).where(eq(maquinas.id, mb!.id)),
    );
    expect(r).toEqual([]);
  });

  it('cannot update records outside the portfolio (0 rows affected)', async () => {
    const t = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    const r = await comoApp(t.id, (tx) =>
      tx
        .update(maquinas)
        .set({ usuarioAtual: 'invasor' })
        .where(eq(maquinas.clienteId, b.id))
        .returning(),
    );
    expect(r).toEqual([]);
  });

  it('tecnico_amplo and gestor see every customer', async () => {
    for (const perfil of ['tecnico_amplo', 'gestor'] as const) {
      const u = await criarUsuario({ perfis: [perfil] });
      for (const [tabela, vistos] of Object.entries(await clientesVistos(u.id))) {
        expect(vistos, `${perfil} ${tabela}`).toEqual([a.id, b.id].sort());
      }
    }
  });
});

describe('customer user (criterion 4, database level)', () => {
  it('sees only machines and sectors of linked units', async () => {
    const outraUnidade = (
      await owner.db.insert(unidades).values({ clienteId: a.id, nome: 'Filial' }).returning()
    )[0]!;
    await criarMaquina({ id: a.id, unidadeId: outraUnidade.id }, { nome: 'PC-FILIAL' });
    const u = await criarUsuario({
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    const ms = await comoApp(u.id, (tx) => tx.select().from(maquinas));
    expect(ms.length).toBe(1);
    expect(ms.every((m) => m.unidadeId === a.unidadeId)).toBe(true);
    const ss = await comoApp(u.id, (tx) => tx.select().from(setores));
    expect(ss.every((s) => s.unidadeId === a.unidadeId)).toBe(true);
  });

  it('without linked units sees no machine at all', async () => {
    const u = await criarUsuario({ perfis: ['cliente'], clientes: [a.id] });
    expect(await comoApp(u.id, (tx) => tx.select().from(maquinas))).toEqual([]);
  });

  it('never sees contracts, tags or machine history (team-only tables)', async () => {
    const u = await criarUsuario({
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    for (const tabela of [contratos, tags, maquinaTags, eventosMaquina]) {
      expect(await comoApp(u.id, (tx) => tx.select().from(tabela))).toEqual([]);
    }
  });

  it('cannot write any record', async () => {
    const u = await criarUsuario({
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    const r = await comoApp(u.id, (tx) =>
      tx.update(maquinas).set({ usuarioAtual: 'x' }).returning(),
    );
    expect(r).toEqual([]);
    await expect(
      comoApp(u.id, (tx) => tx.insert(clientes).values({ codigoCliente: 'X1', razaoSocial: 'X' })),
    ).rejects.toThrow();
  });
});

describe('anonymous context', () => {
  it('sees nothing in the new tables', async () => {
    for (const tabela of Object.values(TABELAS)) {
      expect(await comoApp(null, (tx) => tx.select({ n: sql`1` }).from(tabela))).toEqual([]);
    }
  });
});
