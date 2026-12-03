// Isolation of the pilot release (2026-12-03): the pilot is a matter of the administrator only. A customer user and a technician (with or
// without a portfolio) never see a pilot, its targets or the progress, by the API or directly in the database, and a machine of one
// customer can never be a target under another customer.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { criarAppTeste, get, usuarioLogado, type AppTeste } from './helpers/app.js';
import { comoApp, criarCliente, criarMaquina, criarUsuario, encerrarConexoes, erroDoBanco, limparBanco, owner } from './helpers/db.js';
import { criarPiloto, publicarVersao } from './helpers/piloto.js';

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
let admin: string;
let v07: string;

beforeEach(async () => {
  await limparBanco();
  await owner.db.execute(sql`truncate agente_pilotos, agente_distribuicao cascade`);
  a = await criarCliente('Hospital A');
  b = await criarCliente('Escritório B');
  admin = (await criarUsuario({ perfis: ['admin'] })).id;
  v07 = await publicarVersao('0.7.0');
  await criarPiloto(admin, { versaoId: v07, alvos: [{ clienteId: a.id, maquinaId: null }] });
});

describe('the pilot is invisible to everybody except the administrator', () => {
  it('a customer user gets 404 and technicians get 403 from the API', async () => {
    const cliente = (await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [a.id], unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }] })).cookies;
    const tecnicoComCarteira = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
    const amplo = (await usuarioLogado(t.app, { perfis: ['tecnico_amplo'] })).cookies;
    // A customer user gets the same 404 as for an unknown route, so a team route cannot be told apart.
    expect((await get(t.app, '/api/agente/pilotos', cliente)).statusCode).toBe(404);
    for (const c of [tecnicoComCarteira, amplo]) {
      expect((await get(t.app, '/api/agente/pilotos', c)).statusCode).toBe(403);
    }
  });

  it('in the database the rows are invisible and the functions closed to them', async () => {
    const cliente = (await criarUsuario({ perfis: ['cliente'], clientes: [a.id], unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }] })).id;
    const tecnico = (await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] })).id;
    for (const u of [cliente, tecnico]) {
      const n = await comoApp(u, (tx) => tx.execute<{ n: number }>(sql`select (select count(*) from agente_pilotos)::int + (select count(*) from agente_piloto_alvos)::int as n`));
      expect(n.rows[0]?.n).toBe(0);
      expect(await erroDoBanco(criarPiloto(u, { versaoId: v07, alvos: [{ clienteId: a.id, maquinaId: null }] }))).toMatch(/sem_permissao/);
    }
  });
});

describe('a target never crosses customers', () => {
  it('a machine of customer A cannot be a target under customer B', async () => {
    const mA = (await criarMaquina(a)).id;
    await owner.db.execute(sql`update agente_pilotos set estado = 'encerrado'`);
    const v08 = await publicarVersao('0.8.0');
    await expect(criarPiloto(admin, { versaoId: v08, alvos: [{ clienteId: b.id, maquinaId: mA }] })).rejects.toThrow();
  });
});
