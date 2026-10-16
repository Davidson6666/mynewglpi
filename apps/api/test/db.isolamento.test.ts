// MANDATORY isolation tests (CLAUDE.md §5, §8). Run with `pnpm test:isolamento`.
// They go through the glpi_app role, exactly as the API does, so RLS is what is being tested.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  clientes,
  convites,
  perfis,
  unidades,
  usuarioCarteira,
  usuarioCliente,
} from '../src/db/schema.js';
import { eq } from 'drizzle-orm';
import {
  comoApp,
  criarCliente,
  criarUsuario,
  encerrarConexoes,
  erroDoBanco,
  limparBanco,
} from './helpers/db.js';

afterAll(encerrarConexoes);

let a: Awaited<ReturnType<typeof criarCliente>>;
let b: Awaited<ReturnType<typeof criarCliente>>;

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
});

const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();

describe('customer user (criterion 2, database level)', () => {
  it('sees only its own customer, never another one', async () => {
    const u = await criarUsuario({ perfis: ['cliente'], clientes: [a.id] });
    const visiveis = await comoApp(u.id, (tx) => tx.select().from(clientes));
    expect(ids(visiveis)).toEqual([a.id]);
  });

  it('cannot read another customer even by a valid id', async () => {
    const u = await criarUsuario({ perfis: ['cliente'], clientes: [a.id] });
    const r = await comoApp(u.id, (tx) => tx.select().from(clientes).where(eq(clientes.id, b.id)));
    expect(r).toEqual([]);
  });

  it("cannot read another customer's units or user links", async () => {
    const u = await criarUsuario({ perfis: ['cliente'], clientes: [a.id] });
    await criarUsuario({ perfis: ['cliente'], clientes: [b.id] });
    const r = await comoApp(u.id, async (tx) => ({
      unidades: await tx.select().from(unidades).where(eq(unidades.clienteId, b.id)),
      vinculos: await tx.select().from(usuarioCliente).where(eq(usuarioCliente.clienteId, b.id)),
    }));
    expect(r.unidades).toEqual([]);
    expect(r.vinculos).toEqual([]);
  });

  it('sees only units explicitly allowed', async () => {
    const semUnidade = await criarUsuario({ perfis: ['cliente'], clientes: [a.id] });
    const comUnidade = await criarUsuario({
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    expect(await comoApp(semUnidade.id, (tx) => tx.select().from(unidades))).toEqual([]);
    expect(ids(await comoApp(comUnidade.id, (tx) => tx.select().from(unidades)))).toEqual([
      a.unidadeId,
    ]);
  });

  it('cannot be linked to a unit of another customer', async () => {
    await expect(
      criarUsuario({
        perfis: ['cliente'],
        clientes: [a.id],
        unidades: [{ clienteId: a.id, unidadeId: b.unidadeId }],
      }),
    ).rejects.toThrow();
  });

  it('is never widened by team permissions granted by mistake', async () => {
    const u = await criarUsuario({
      perfis: ['cliente', 'admin'],
      tipo: 'cliente',
      clientes: [a.id],
    });
    expect(ids(await comoApp(u.id, (tx) => tx.select().from(clientes)))).toEqual([a.id]);
  });
});

describe('team users', () => {
  it('tecnico sees only customers in the portfolio', async () => {
    const t = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    expect(ids(await comoApp(t.id, (tx) => tx.select().from(clientes)))).toEqual([a.id]);
    expect(
      await comoApp(t.id, (tx) => tx.select().from(unidades).where(eq(unidades.clienteId, b.id))),
    ).toEqual([]);
  });

  it('tecnico sees only its own portfolio rows', async () => {
    const t1 = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    await criarUsuario({ perfis: ['tecnico'], carteira: [b.id] });
    const linhas = await comoApp(t1.id, (tx) => tx.select().from(usuarioCarteira));
    expect(linhas.map((l) => l.clienteId)).toEqual([a.id]);
  });

  it('tecnico_amplo, gestor and admin see all customers', async () => {
    for (const perfil of ['tecnico_amplo', 'gestor', 'admin'] as const) {
      const u = await criarUsuario({ perfis: [perfil] });
      expect(ids(await comoApp(u.id, (tx) => tx.select().from(clientes)))).toEqual(
        [a.id, b.id].sort(),
      );
    }
  });

  it('individual revocation of ver_todos_clientes hides customers outside the portfolio', async () => {
    const g = await criarUsuario({
      perfis: ['gestor'],
      individuais: [{ permissao: 'ver_todos_clientes', concedida: false }],
    });
    expect(await comoApp(g.id, (tx) => tx.select().from(clientes))).toEqual([]);
  });

  it('a deactivated user sees nothing', async () => {
    const u = await criarUsuario({ perfis: ['admin'], ativo: false });
    expect(await comoApp(u.id, (tx) => tx.select().from(clientes))).toEqual([]);
  });

  it('anonymous context sees nothing', async () => {
    expect(await comoApp(null, (tx) => tx.select().from(clientes))).toEqual([]);
    expect(await comoApp(null, (tx) => tx.select().from(unidades))).toEqual([]);
  });
});

describe('invitations', () => {
  it('cannot create an invitation for a customer outside visibility', async () => {
    // A tecnico with convidar_usuarios granted, but only customer A in the portfolio.
    const t = await criarUsuario({
      perfis: ['tecnico'],
      carteira: [a.id],
      individuais: [{ permissao: 'convidar_usuarios', concedida: true }],
    });
    const [perfilCliente] = await comoApp(t.id, (tx) =>
      tx.select().from(perfis).where(eq(perfis.codigo, 'cliente')),
    );
    const novo = (clienteId: string) => ({
      email: `x${Math.random()}@teste.local`,
      clienteId,
      perfilId: perfilCliente!.id,
      criadoPorId: t.id,
      tokenHash: `hash-${Math.random()}`,
      expiraEm: new Date(Date.now() + 3600_000),
    });
    expect(
      await erroDoBanco(comoApp(t.id, (tx) => tx.insert(convites).values(novo(b.id)))),
    ).toMatch(/row-level security/);
    await expect(
      comoApp(t.id, (tx) => tx.insert(convites).values(novo(a.id))),
    ).resolves.toBeDefined();
  });
});
