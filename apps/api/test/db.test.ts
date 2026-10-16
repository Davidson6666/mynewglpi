import {
  PERFIS,
  PERMISSOES,
  permissoesEfetivas,
  type Perfil,
  type PermissaoIndividual,
} from '@glpi/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { auditoria, convites, perfis, permissoes, usuarios } from '../src/db/schema.js';
import {
  comoApp,
  criarCliente,
  criarUsuario,
  encerrarConexoes,
  erroDoBanco,
  limparBanco,
  owner,
} from './helpers/db.js';

afterAll(encerrarConexoes);
beforeEach(limparBanco);

describe('auditoria is insert-only for the application role (criterion 6)', () => {
  it('accepts INSERT and rejects UPDATE, DELETE and TRUNCATE', async () => {
    const admin = await criarUsuario({ perfis: ['admin'] });
    await comoApp(admin.id, (tx) =>
      tx.insert(auditoria).values({ usuarioId: admin.id, acao: 'logout' }),
    );

    expect(
      await erroDoBanco(
        comoApp(admin.id, (tx) => tx.update(auditoria).set({ acao: 'login_sucesso' })),
      ),
    ).toMatch(/permission denied/);
    expect(await erroDoBanco(comoApp(admin.id, (tx) => tx.delete(auditoria)))).toMatch(
      /permission denied/,
    );
    expect(
      await erroDoBanco(comoApp(admin.id, (tx) => tx.execute(sql`truncate auditoria`))),
    ).toMatch(/permission denied/);

    const linhas = await owner.db.select().from(auditoria);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]?.acao).toBe('logout');
  });

  it('anonymous context can insert (failed logins) but cannot read', async () => {
    await comoApp(null, (tx) => tx.insert(auditoria).values({ acao: 'login_falha' }));
    expect(await comoApp(null, (tx) => tx.select().from(auditoria))).toEqual([]);
  });

  it('only users with ver_auditoria can read it', async () => {
    const tecnico = await criarUsuario({ perfis: ['tecnico'] });
    const gestor = await criarUsuario({ perfis: ['gestor'] });
    await owner.db.insert(auditoria).values({ acao: 'logout' });
    expect(await comoApp(tecnico.id, (tx) => tx.select().from(auditoria))).toHaveLength(0);
    expect(await comoApp(gestor.id, (tx) => tx.select().from(auditoria))).toHaveLength(1);
  });

  it('gestor does not see audit rows of customers outside visibility after revocation', async () => {
    const c = await criarCliente();
    const gestor = await criarUsuario({
      perfis: ['gestor'],
      individuais: [{ permissao: 'ver_todos_clientes', concedida: false }],
    });
    await owner.db.insert(auditoria).values({ acao: 'logout', clienteId: c.id });
    expect(await comoApp(gestor.id, (tx) => tx.select().from(auditoria))).toHaveLength(0);
  });

  it('rejects detalhes keys outside the fixed list', async () => {
    const erro = await erroDoBanco(
      comoApp(null, (tx) =>
        tx.insert(auditoria).values({ acao: 'login_falha', detalhes: { senha: 'x' } }),
      ),
    );
    expect(erro).toMatch(/auditoria_detalhes_chaves/);
    await comoApp(null, (tx) =>
      tx
        .insert(auditoria)
        .values({ acao: 'login_falha', detalhes: { motivo: 'credenciais_invalidas' } }),
    );
  });
});

describe('reference tables', () => {
  it('application role cannot change profiles or permissions', async () => {
    const admin = await criarUsuario({ perfis: ['admin'] });
    expect(
      await erroDoBanco(comoApp(admin.id, (tx) => tx.insert(permissoes).values({ codigo: 'x' }))),
    ).toMatch(/permission denied/);
    expect(
      await erroDoBanco(comoApp(admin.id, (tx) => tx.update(perfis).set({ nome: 'x' }))),
    ).toMatch(/permission denied/);
  });

  it('seed matches the permission list in code', async () => {
    const codigos = (await owner.db.select().from(permissoes)).map((p) => p.codigo).sort();
    expect(codigos).toEqual([...PERMISSOES].sort());
  });
});

describe('profile + individual permission combination (SQL mirrors TypeScript)', () => {
  const casos: { perfis: Perfil[]; individuais: PermissaoIndividual[] }[] = [
    { perfis: ['tecnico'], individuais: [] },
    { perfis: ['tecnico'], individuais: [{ permissao: 'ver_relatorios', concedida: true }] },
    { perfis: ['tecnico'], individuais: [{ permissao: 'conectar_remoto', concedida: false }] },
    {
      perfis: ['gestor', 'tecnico'],
      individuais: [{ permissao: 'ver_auditoria', concedida: false }],
    },
    {
      perfis: ['admin'],
      individuais: [
        { permissao: 'gerenciar_usuarios', concedida: false },
        { permissao: 'ver_todos_clientes', concedida: false },
      ],
    },
    ...PERFIS.map((p) => ({ perfis: [p], individuais: [] })),
  ];

  for (const caso of casos) {
    it(`${caso.perfis.join('+')} ${JSON.stringify(caso.individuais)}`, async () => {
      const u = await criarUsuario({
        perfis: caso.perfis,
        tipo: 'equipe',
        individuais: caso.individuais,
      });
      const r = await comoApp(u.id, (tx) =>
        tx.execute<{ p: string[] }>(sql`select app_permissoes() as p`),
      );
      expect([...(r.rows[0]?.p ?? [])].sort()).toEqual(
        permissoesEfetivas(caso.perfis, caso.individuais).sort(),
      );
    });
  }

  it('a deactivated user has no permissions', async () => {
    const u = await criarUsuario({ perfis: ['admin'], ativo: false });
    const r = await comoApp(u.id, (tx) =>
      tx.execute<{ p: string[] }>(sql`select app_permissoes() as p`),
    );
    expect(r.rows[0]?.p).toEqual([]);
  });
});

describe('aceitar_convite (criterion 4, database level)', () => {
  async function novoConvite(expiraEm: Date) {
    const admin = await criarUsuario({ perfis: ['admin'] });
    const [perfil] = await owner.db.select().from(perfis).where(eq(perfis.codigo, 'tecnico'));
    const tokenHash = `hash-${Math.random()}`;
    await owner.db.insert(convites).values({
      email: `novo${Math.random()}@teste.local`,
      perfilId: perfil!.id,
      criadoPorId: admin.id,
      tokenHash,
      expiraEm,
    });
    return tokenHash;
  }

  const aceitar = (hash: string) =>
    comoApp(null, (tx) =>
      tx.execute<{ id: string | null }>(
        sql`select aceitar_convite(${hash}, 'Fulano', 'hash-da-senha', '127.0.0.1') as id`,
      ),
    ).then((r) => r.rows[0]?.id ?? null);

  it('creates the user once and refuses a second use', async () => {
    const hash = await novoConvite(new Date(Date.now() + 3600_000));
    const id = await aceitar(hash);
    expect(id).toBeTruthy();
    expect(await aceitar(hash)).toBeNull();
    const [u] = await owner.db.select().from(usuarios).where(eq(usuarios.id, id!));
    expect(u?.tipo).toBe('equipe');
  });

  it('refuses an expired invitation', async () => {
    const hash = await novoConvite(new Date(Date.now() - 1000));
    expect(await aceitar(hash)).toBeNull();
    expect(await owner.db.select().from(usuarios).where(eq(usuarios.nome, 'Fulano'))).toEqual([]);
  });
});
