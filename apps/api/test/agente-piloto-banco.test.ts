// The pilot release at the database (2026-12-03, migration 0071; docs/superpowers/specs/2026-12-03-liberacao-em-etapas-design.md): who may
// create, resume, promote and end a pilot, what it refuses, and what each action leaves behind (state and audit).
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { acaoDoPiloto, criarPiloto, definirEstavel, publicarVersao } from './helpers/piloto.js';
import { comoApp, criarCliente, criarMaquina, criarUsuario, encerrarConexoes, erroDoBanco, limparBanco, owner } from './helpers/db.js';

afterAll(encerrarConexoes);

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let admin: string;
let v06: string;
let v07: string;
let maquinaA: string;

const estado = async (id: string) =>
  (await owner.db.execute<{ estado: string; medir_desde: Date }>(sql`select estado, medir_desde from agente_pilotos where id = ${id}::uuid`)).rows[0];
const auditorias = async (acao: string) =>
  (await owner.db.execute<{ detalhes: unknown }>(sql`select detalhes from auditoria where acao = ${acao}::acao_auditoria`)).rows;

beforeEach(async () => {
  await limparBanco();
  await owner.db.execute(sql`truncate agente_pilotos, agente_distribuicao cascade`);
  a = await criarCliente('Hospital A');
  b = await criarCliente('Escritório B');
  maquinaA = (await criarMaquina(a)).id;
  admin = (await criarUsuario({ perfis: ['admin'] })).id;
  v06 = await publicarVersao('0.6.0');
  v07 = await publicarVersao('0.7.0');
});

describe('agente_piloto_criar', () => {
  it('creates an active pilot with a customer target and a machine target, and audits it without any customer text', async () => {
    const id = await criarPiloto(admin, { versaoId: v07, alvos: [{ clienteId: b.id, maquinaId: null }, { clienteId: a.id, maquinaId: maquinaA }] });
    const e = await estado(id);
    expect(e?.estado).toBe('ativo');
    const alvos = await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from agente_piloto_alvos where piloto_id = ${id}::uuid`);
    expect(alvos.rows[0]?.n).toBe(2);
    const aud = await auditorias('agente_piloto_criado');
    expect(aud).toHaveLength(1);
    expect(JSON.stringify(aud[0]?.detalhes)).not.toContain('Hospital');
  });

  it('refuses a second pilot on the platform while one is active or paused', async () => {
    const id = await criarPiloto(admin, { versaoId: v07, alvos: [{ clienteId: a.id, maquinaId: null }] });
    const v08 = await publicarVersao('0.8.0');
    await expect(criarPiloto(admin, { versaoId: v08, alvos: [{ clienteId: a.id, maquinaId: null }] })).rejects.toThrow();
    await owner.db.execute(sql`update agente_pilotos set estado = 'pausado' where id = ${id}::uuid`);
    await expect(criarPiloto(admin, { versaoId: v08, alvos: [{ clienteId: a.id, maquinaId: null }] })).rejects.toThrow();
  });

  it('refuses a version of another platform and a version that is not newer than the stable one', async () => {
    const legado = await publicarVersao('0.9.0', 'windows-legado-386');
    await expect(criarPiloto(admin, { versaoId: legado, alvos: [{ clienteId: a.id, maquinaId: null }] })).rejects.toThrow();
    await definirEstavel(v07);
    await expect(criarPiloto(admin, { versaoId: v06, alvos: [{ clienteId: a.id, maquinaId: null }] })).rejects.toThrow();
    await expect(criarPiloto(admin, { versaoId: v07, alvos: [{ clienteId: a.id, maquinaId: null }] })).rejects.toThrow();
  });

  it('refuses no targets, 201 targets and a machine that is not of the customer in the target', async () => {
    await expect(criarPiloto(admin, { versaoId: v07, alvos: [] })).rejects.toThrow();
    const muitos = Array.from({ length: 201 }, () => ({ clienteId: a.id, maquinaId: null }));
    await expect(criarPiloto(admin, { versaoId: v07, alvos: muitos })).rejects.toThrow();
    await expect(criarPiloto(admin, { versaoId: v07, alvos: [{ clienteId: b.id, maquinaId: maquinaA }] })).rejects.toThrow();
  });

  it('is closed to the manager and to the technician: only gerenciar_configuracoes', async () => {
    for (const perfil of ['gestor', 'tecnico'] as const) {
      const u = (await criarUsuario({ perfis: [perfil] })).id;
      const msg = await erroDoBanco(criarPiloto(u, { versaoId: v07, alvos: [{ clienteId: a.id, maquinaId: null }] }));
      expect(msg).toMatch(/sem_permissao/);
    }
  });
});

describe('retomar, encerrar and promover', () => {
  let id: string;
  beforeEach(async () => {
    id = await criarPiloto(admin, { versaoId: v07, alvos: [{ clienteId: a.id, maquinaId: null }] });
  });
  const pausar = () => owner.db.execute(sql`update agente_pilotos set estado = 'pausado' where id = ${id}::uuid`);

  it('resumes only a paused pilot and restarts the measure from now', async () => {
    await expect(acaoDoPiloto(admin, 'retomar', id)).rejects.toThrow();
    await pausar();
    await owner.db.execute(sql`update agente_pilotos set medir_desde = now() - interval '3 hours' where id = ${id}::uuid`);
    await acaoDoPiloto(admin, 'retomar', id);
    const e = await estado(id);
    expect(e?.estado).toBe('ativo');
    expect(Date.now() - new Date(e!.medir_desde).getTime()).toBeLessThan(60_000);
    expect(await auditorias('agente_piloto_retomado')).toHaveLength(1);
  });

  it('ends an active or a paused pilot, and only once', async () => {
    await acaoDoPiloto(admin, 'encerrar', id);
    expect((await estado(id))?.estado).toBe('encerrado');
    await expect(acaoDoPiloto(admin, 'encerrar', id)).rejects.toThrow();
    expect(await auditorias('agente_piloto_encerrado')).toHaveLength(1);
  });

  it('promotes only an active pilot: its version becomes the stable one and the pause mark is cleared', async () => {
    await owner.db.execute(sql`insert into agente_distribuicao (plataforma, versao_estavel_id, pausa_automatica_em) values ('windows-amd64', ${v06}::uuid, now())
      on conflict (plataforma) do update set versao_estavel_id = excluded.versao_estavel_id, pausa_automatica_em = excluded.pausa_automatica_em`);
    await pausar();
    await expect(acaoDoPiloto(admin, 'promover', id)).rejects.toThrow();
    await owner.db.execute(sql`update agente_pilotos set estado = 'ativo' where id = ${id}::uuid`);
    await acaoDoPiloto(admin, 'promover', id);
    expect((await estado(id))?.estado).toBe('promovido');
    const d = await owner.db.execute<{ versao_estavel_id: string; pausa_automatica_em: Date | null }>(sql`select versao_estavel_id, pausa_automatica_em from agente_distribuicao where plataforma = 'windows-amd64'`);
    expect(d.rows[0]?.versao_estavel_id).toBe(v07);
    expect(d.rows[0]?.pausa_automatica_em).toBeNull();
    expect(await auditorias('agente_piloto_promovido')).toHaveLength(1);
  });

  it('refuses every action to a user without gerenciar_configuracoes', async () => {
    const gestor = (await criarUsuario({ perfis: ['gestor'] })).id;
    for (const f of ['retomar', 'promover', 'encerrar'] as const) {
      expect(await erroDoBanco(acaoDoPiloto(gestor, f, id))).toMatch(/sem_permissao/);
    }
  });
});

describe('agente_versao_maior', () => {
  it('compares versions as numbers, not as text', async () => {
    const r = await owner.db.execute<{ x: boolean; y: boolean; z: boolean }>(
      sql`select agente_versao_maior('0.10.0', '0.9.9') as x, agente_versao_maior('0.9.9', '0.9.9') as y, agente_versao_maior('1.0.0', '0.99.99') as z`,
    );
    expect(r.rows[0]).toEqual({ x: true, y: false, z: true });
  });
});

describe('access to the tables', () => {
  it('the application role never writes them directly, not even an administrator', async () => {
    for (const c of ["update agente_pilotos set estado = 'ativo'", 'delete from agente_piloto_alvos', "insert into agente_pilotos (plataforma, versao_id) values ('windows-amd64', gen_random_uuid())"]) {
      expect(await erroDoBanco(comoApp(admin, (tx) => tx.execute(sql.raw(c))))).toMatch(/permission denied/);
    }
  });

  it('only gerenciar_configuracoes sees the rows (the manager and the technician see none)', async () => {
    await criarPiloto(admin, { versaoId: v07, alvos: [{ clienteId: a.id, maquinaId: null }] });
    const conta = (u: string) => comoApp(u, (tx) => tx.execute<{ n: number }>(sql`select (select count(*) from agente_pilotos)::int + (select count(*) from agente_piloto_alvos)::int as n`));
    expect((await conta(admin)).rows[0]?.n).toBe(2);
    for (const perfil of ['gestor', 'tecnico'] as const) {
      expect((await conta((await criarUsuario({ perfis: [perfil] })).id)).rows[0]?.n).toBe(0);
    }
  });
});

describe('definir the stable version (the existing function)', () => {
  it('clears the automatic pause mark: choosing the version again resumes the offer', async () => {
    await owner.db.execute(sql`insert into agente_distribuicao (plataforma, versao_estavel_id, pausa_automatica_em) values ('windows-amd64', ${v06}::uuid, now())`);
    await comoApp(admin, (tx) => tx.execute(sql`select agente_distribuicao_definir('windows-amd64', ${v06}::uuid, 'liberar de novo')`));
    const d = await owner.db.execute<{ p: Date | null }>(sql`select pausa_automatica_em as p from agente_distribuicao where plataforma = 'windows-amd64'`);
    expect(d.rows[0]?.p).toBeNull();
  });
});
