// The automatic pause of the release (2026-12-03, migration 0071): of the machines that moved to the offered version in the last 60 minutes
// (after the pilot was created or resumed), if 2 or more AND 30% or more have no heartbeat for 20 minutes, the offer is paused (pilot or
// stable). It only pauses: nothing is undone, and the stable version is kept.
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { criarPiloto, definirEstavel, maquinaAtualizada, publicarVersao } from './helpers/piloto.js';
import { comoApp, criarCliente, criarUsuario, encerrarConexoes, erroDoBanco, limparBanco, owner, sistema } from './helpers/db.js';

afterAll(encerrarConexoes);

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
const PLAT = 'windows-amd64';

let a: Cliente;
let admin: string;
let v06: string;
let v07: string;
let pilotoId: string;

const conferir = async () =>
  (await sistema.db.execute<{ tipo: string; referencia_id: string; plataforma: string; versao: string; atualizaram: number; sem_sinal: number }>(sql`select * from agente_liberacao_conferir()`)).rows;
const estadoDoPiloto = async () => (await owner.db.execute<{ estado: string }>(sql`select estado from agente_pilotos where id = ${pilotoId}::uuid`)).rows[0]?.estado;
const pausaDaEstavel = async () => (await owner.db.execute<{ p: Date | null }>(sql`select pausa_automatica_em as p from agente_distribuicao where plataforma = ${PLAT}`)).rows[0]?.p;

beforeEach(async () => {
  await limparBanco();
  await owner.db.execute(sql`truncate agente_pilotos, agente_distribuicao cascade`);
  a = await criarCliente('Hospital A');
  admin = (await criarUsuario({ perfis: ['admin'] })).id;
  v06 = await publicarVersao('0.6.0');
  v07 = await publicarVersao('0.7.0');
  await definirEstavel(v06);
  await owner.db.execute(sql`update agente_distribuicao set alterado_em = now() - interval '5 hours'`);
  pilotoId = await criarPiloto(admin, { versaoId: v07, alvos: [{ clienteId: a.id, maquinaId: null }] });
  await owner.db.execute(sql`update agente_pilotos set medir_desde = now() - interval '5 hours' where id = ${pilotoId}::uuid`);
});

describe('the pilot', () => {
  it('pauses with 2 of 5 silent for 25 minutes (40%), tells once, and does not repeat', async () => {
    for (let i = 0; i < 3; i++) await maquinaAtualizada(a);
    for (let i = 0; i < 2; i++) await maquinaAtualizada(a, { semSinalHa: 25 });
    expect(await conferir()).toEqual([{ tipo: 'piloto', referencia_id: pilotoId, plataforma: PLAT, versao: '0.7.0', atualizaram: 5, sem_sinal: 2 }]);
    expect(await estadoDoPiloto()).toBe('pausado');
    expect(await conferir()).toEqual([]);
  });

  it('applies the two limits together: 20% of 10 does not pause, 1 of 2 does not pause, 3 of 10 (30%) pauses', async () => {
    for (let i = 0; i < 8; i++) await maquinaAtualizada(a);
    for (let i = 0; i < 2; i++) await maquinaAtualizada(a, { semSinalHa: 25 });
    expect(await conferir()).toEqual([]);
    await limparBanco();
    await owner.db.execute(sql`truncate agente_pilotos, agente_distribuicao cascade`);
    a = await criarCliente('Hospital A');
    admin = (await criarUsuario({ perfis: ['admin'] })).id;
    v06 = await publicarVersao('0.6.0');
    v07 = await publicarVersao('0.7.0');
    pilotoId = await criarPiloto(admin, { versaoId: v07, alvos: [{ clienteId: a.id, maquinaId: null }] });
    await owner.db.execute(sql`update agente_pilotos set medir_desde = now() - interval '5 hours' where id = ${pilotoId}::uuid`);
    await maquinaAtualizada(a);
    await maquinaAtualizada(a, { semSinalHa: 25 });
    expect(await conferir()).toEqual([]);
    for (let i = 0; i < 6; i++) await maquinaAtualizada(a);
    for (let i = 0; i < 2; i++) await maquinaAtualizada(a, { semSinalHa: 25 });
    expect((await conferir()).map((r) => [r.atualizaram, r.sem_sinal])).toEqual([[10, 3]]);
  });

  it('a silence shorter than 20 minutes is not silence, and a machine that never spoke is', async () => {
    for (let i = 0; i < 3; i++) await maquinaAtualizada(a, { semSinalHa: 15 });
    expect(await conferir()).toEqual([]);
    for (let i = 0; i < 3; i++) await maquinaAtualizada(a, { semSinalHa: null });
    expect((await conferir()).map((r) => r.sem_sinal)).toEqual([3]);
  });

  it('ignores updates of more than 60 minutes, updates before the measure started, other versions and revoked agents', async () => {
    for (let i = 0; i < 3; i++) await maquinaAtualizada(a, { semSinalHa: 40, atualizouHa: 61 });
    for (let i = 0; i < 3; i++) await maquinaAtualizada(a, { semSinalHa: 40, versaoAlvo: '0.6.5' });
    for (let i = 0; i < 3; i++) await maquinaAtualizada(a, { semSinalHa: 40, revogado: true });
    await maquinaAtualizada(a);
    expect(await conferir()).toEqual([]);
    await owner.db.execute(sql`update agente_pilotos set medir_desde = now() where id = ${pilotoId}::uuid`);
    for (let i = 0; i < 3; i++) await maquinaAtualizada(a, { semSinalHa: 40, atualizouHa: 10 });
    expect(await conferir()).toEqual([]);
  });

  it('ignores a machine that is not a target of the pilot', async () => {
    const b = await criarCliente('Escritório B');
    for (let i = 0; i < 4; i++) await maquinaAtualizada(b, { semSinalHa: 40 });
    await maquinaAtualizada(a);
    expect(await conferir()).toEqual([]);
  });

  it('never looks at a pilot that is not active', async () => {
    for (let i = 0; i < 3; i++) await maquinaAtualizada(a, { semSinalHa: 40 });
    await owner.db.execute(sql`update agente_pilotos set estado = 'encerrado' where id = ${pilotoId}::uuid`);
    expect(await conferir()).toEqual([]);
  });

  it('audits the pause with no user and counts only', async () => {
    for (let i = 0; i < 3; i++) await maquinaAtualizada(a, { semSinalHa: 40 });
    await conferir();
    const r = await owner.db.execute<{ usuario_id: string | null; detalhes: unknown }>(sql`select usuario_id, detalhes from auditoria where acao = 'agente_piloto_pausado'`);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]?.usuario_id).toBeNull();
    expect(JSON.stringify(r.rows[0]?.detalhes)).not.toContain('Hospital');
  });
});

describe('the stable version', () => {
  beforeEach(async () => {
    await owner.db.execute(sql`update agente_pilotos set estado = 'encerrado' where id = ${pilotoId}::uuid`);
    await definirEstavel(v07);
    await owner.db.execute(sql`update agente_distribuicao set alterado_em = now() - interval '2 hours'`);
  });

  it('pauses the offer, keeps the stable version, tells once, and does not repeat', async () => {
    for (let i = 0; i < 2; i++) await maquinaAtualizada(a);
    for (let i = 0; i < 2; i++) await maquinaAtualizada(a, { semSinalHa: 30 });
    const r = await conferir();
    expect(r.map((x) => [x.tipo, x.versao, x.atualizaram, x.sem_sinal])).toEqual([['estavel', '0.7.0', 4, 2]]);
    expect(await pausaDaEstavel()).not.toBeNull();
    const d = await owner.db.execute<{ versao_estavel_id: string }>(sql`select versao_estavel_id from agente_distribuicao where plataforma = ${PLAT}`);
    expect(d.rows[0]?.versao_estavel_id).toBe(v07);
    expect(await conferir()).toEqual([]);
  });

  it('only counts updates made after the stable version was chosen', async () => {
    for (let i = 0; i < 3; i++) await maquinaAtualizada(a, { semSinalHa: 40, atualizouHa: 150 });
    await maquinaAtualizada(a);
    expect(await conferir()).toEqual([]);
    expect(await pausaDaEstavel()).toBeNull();
  });

  it('a pause of the pilot does not pause the stable version', async () => {
    const v08 = await publicarVersao('0.8.0');
    await owner.db.execute(sql`update agente_pilotos set estado = 'encerrado' where id = ${pilotoId}::uuid`);
    pilotoId = await criarPiloto(admin, { versaoId: v08, alvos: [{ clienteId: a.id, maquinaId: null }] });
    await owner.db.execute(sql`update agente_pilotos set medir_desde = now() - interval '5 hours' where id = ${pilotoId}::uuid`);
    for (let i = 0; i < 3; i++) await maquinaAtualizada(a, { semSinalHa: 40, versaoAlvo: '0.8.0' });
    expect((await conferir()).map((x) => x.tipo)).toEqual(['piloto']);
    expect(await pausaDaEstavel()).toBeNull();
  });
});

describe('who can call it', () => {
  it('only the scheduled jobs: the application and an administrator get permission denied', async () => {
    expect(await erroDoBanco(comoApp(admin, (tx) => tx.execute(sql`select * from agente_liberacao_conferir()`)))).toMatch(/permission denied/);
  });
});
