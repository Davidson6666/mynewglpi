// MANDATORY isolation test for migration 0029: the scheduled-jobs role (glpi_sistema) must work WITHOUT BYPASSRLS (a managed
// PostgreSQL gives no superuser, so the role cannot have it). Its access to every customer's rows is written as explicit policies,
// exactly as wide as its table privileges and aimed at that one role. Nothing may open a door for the application role.
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarConexoes, owner } from './helpers/db.js';

afterAll(encerrarConexoes);

interface Politica {
  tabela: string;
  comando: string;
  papeis: string[];
}

async function politicasDoSistema(): Promise<Politica[]> {
  const r = await owner.pool.query<{ tabela: string; comando: string; papeis: string[] }>(
    `SELECT tablename AS tabela, cmd AS comando, roles::text[] AS papeis FROM pg_policies
      WHERE policyname LIKE 'sistema!_%' ESCAPE '!' ORDER BY tablename, cmd`,
  );
  return r.rows;
}

describe('glpi_sistema reads and writes by explicit policy, not by a free pass', () => {
  it('every "sistema_*" policy is for glpi_sistema alone: never for glpi_app, never for PUBLIC', async () => {
    const politicas = await politicasDoSistema();
    expect(politicas.length).toBeGreaterThan(0);
    for (const p of politicas)
      expect(p.papeis, `${p.tabela} ${p.comando}`).toEqual(['glpi_sistema']);
  });

  it('there is a policy for each command the role is granted, and for no other', async () => {
    const r = await owner.pool.query<{ tabela: string; privilegio: string }>(
      `SELECT table_name AS tabela, privilege_type AS privilegio FROM information_schema.role_table_grants
        WHERE grantee = 'glpi_sistema' AND table_schema = 'public' AND privilege_type IN ('SELECT', 'INSERT', 'UPDATE')`,
    );
    const colunas = await owner.pool.query<{ tabela: string }>(
      `SELECT DISTINCT table_name AS tabela FROM information_schema.column_privileges
        WHERE grantee = 'glpi_sistema' AND table_schema = 'public' AND privilege_type = 'UPDATE'`,
    );
    const concedido = new Set(r.rows.map((x) => `${x.tabela}:${x.privilegio}`));
    for (const c of colunas.rows) concedido.add(`${c.tabela}:UPDATE`);
    const comRls = new Set(
      (
        await owner.pool.query<{ tabela: string }>(
          `SELECT relname AS tabela FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relrowsecurity`,
        )
      ).rows.map((x) => x.tabela),
    );
    const esperado = new Set([...concedido].filter((k) => comRls.has(k.split(':')[0] ?? '')));
    const existentes = new Set(
      (await politicasDoSistema()).map(
        (p) => `${p.tabela}:${p.comando === 'SELECT' ? 'SELECT' : p.comando}`,
      ),
    );
    expect(esperado.size).toBeGreaterThan(10);
    // Every privilege on a table that has RLS is backed by a policy...
    expect([...esperado].filter((k) => !existentes.has(k))).toEqual([]);
    // ...and no policy exists without a privilege behind it (so the policies are not wider than the grants).
    expect([...existentes].filter((k) => !concedido.has(k))).toEqual([]);
  });

  it('the policies do not touch tables the role has no privilege on (machines, remote ids, comments, audit stay out of reach)', async () => {
    const tabelas = new Set((await politicasDoSistema()).map((p) => p.tabela));
    for (const proibida of [
      'maquinas',
      'chamado_comentarios',
      'auditoria',
      'agentes',
      'sessoes_remotas',
    ]) {
      expect(tabelas.has(proibida), proibida).toBe(false);
    }
  });
});
