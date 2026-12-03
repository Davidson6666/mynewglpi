// The API of the pilot release (2026-12-03): only gerenciar_configuracoes (admin); errors in plain Portuguese; the progress is counted from
// the machines of the targets and their active agents.
import type { PilotoDoAgente } from '@glpi/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { criarAppTeste, get, post, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import { criarCliente, encerrarConexoes, limparBanco, owner } from './helpers/db.js';
import { definirEstavel, maquinaAtualizada, publicarVersao } from './helpers/piloto.js';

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
let admin: Cookies;
let v06: string;
let v07: string;

const criar = (cookies: Cookies, corpo: object) => post(t.app, '/api/agente/pilotos', corpo, cookies);
const corpoDe = (alvos: object[], extra: object = {}) => ({ plataforma: 'windows-amd64', versaoId: v07, alvos, motivo: 'testar nas máquinas da loja', ...extra });

beforeEach(async () => {
  await limparBanco();
  await owner.db.execute(sql`truncate agente_pilotos, agente_distribuicao cascade`);
  a = await criarCliente('Hospital A');
  b = await criarCliente('Escritório B');
  admin = (await usuarioLogado(t.app, { perfis: ['admin'] })).cookies;
  v06 = await publicarVersao('0.6.0');
  v07 = await publicarVersao('0.7.0');
  await definirEstavel(v06);
});

describe('the administrator', () => {
  it('creates a pilot, lists it with the targets and counts the progress, and ends it', async () => {
    const m1 = await maquinaAtualizada(a, { versaoAlvo: '0.7.0' });
    await maquinaAtualizada(a, { versaoAlvo: '0.7.0', semSinalHa: 30 });
    await maquinaAtualizada(a, { versaoAlvo: '0.5.0' });
    await maquinaAtualizada(b, { versaoAlvo: '0.7.0' });
    const r = await criar(admin, corpoDe([{ clienteId: a.id, maquinaId: null }]));
    expect(r.statusCode).toBe(201);
    const p = r.json<PilotoDoAgente>();
    expect(p).toMatchObject({ plataforma: 'windows-amd64', versao: '0.7.0', estado: 'ativo', motivo: 'testar nas máquinas da loja' });
    expect(p.alvos).toEqual([{ clienteId: a.id, clienteNome: 'Hospital A', maquinaId: null, maquinaNome: null }]);
    expect(p.andamento).toEqual({ maquinas: 3, atualizaram: 2, online: 1, semSinal: 1 });
    expect(m1).toBeTruthy();

    const lista = await get(t.app, '/api/agente/pilotos', admin);
    expect(lista.statusCode).toBe(200);
    expect(lista.json<PilotoDoAgente[]>().map((x) => x.id)).toEqual([p.id]);

    const fim = await post(t.app, `/api/agente/pilotos/${p.id}/encerrar`, { motivo: 'já vi o que queria' }, admin);
    expect(fim.statusCode).toBe(200);
    expect(fim.json<PilotoDoAgente>().estado).toBe('encerrado');
  });

  it('names a machine target', async () => {
    const m = await maquinaAtualizada(a);
    const nome = (await owner.db.execute<{ nome: string }>(sql`select nome from maquinas where id = ${m}::uuid`)).rows[0]!.nome;
    const r = await criar(admin, corpoDe([{ clienteId: a.id, maquinaId: m }]));
    expect(r.json<PilotoDoAgente>().alvos[0]).toMatchObject({ maquinaId: m, maquinaNome: nome });
  });

  it('resumes, promotes and refuses an action that does not fit the state', async () => {
    const p = (await criar(admin, corpoDe([{ clienteId: a.id, maquinaId: null }]))).json<PilotoDoAgente>();
    const retomar = await post(t.app, `/api/agente/pilotos/${p.id}/retomar`, { motivo: 'não estava pausado' }, admin);
    expect(retomar.statusCode).toBe(409);
    expect(retomar.json<{ mensagem?: string; erro?: string }>()).toMatchObject({});
    await owner.db.execute(sql`update agente_pilotos set estado = 'pausado' where id = ${p.id}::uuid`);
    expect((await post(t.app, `/api/agente/pilotos/${p.id}/retomar`, { motivo: 'foi alarme falso' }, admin)).json<PilotoDoAgente>().estado).toBe('ativo');
    const promover = await post(t.app, `/api/agente/pilotos/${p.id}/promover`, { motivo: 'deu tudo certo' }, admin);
    expect(promover.json<PilotoDoAgente>().estado).toBe('promovido');
    const d = await owner.db.execute<{ id: string }>(sql`select versao_estavel_id as id from agente_distribuicao where plataforma = 'windows-amd64'`);
    expect(d.rows[0]?.id).toBe(v07);
  });

  it('lists the living pilot and the last finished one of each platform', async () => {
    const p1 = (await criar(admin, corpoDe([{ clienteId: a.id, maquinaId: null }]))).json<PilotoDoAgente>();
    await post(t.app, `/api/agente/pilotos/${p1.id}/encerrar`, { motivo: 'primeiro teste' }, admin);
    const v08 = await publicarVersao('0.8.0');
    const p2 = (await criar(admin, corpoDe([{ clienteId: a.id, maquinaId: null }], { versaoId: v08 }))).json<PilotoDoAgente>();
    const ids = (await get(t.app, '/api/agente/pilotos', admin)).json<PilotoDoAgente[]>().map((x) => x.id);
    expect(ids).toEqual([p2.id, p1.id]);
  });
});

describe('mistakes, in plain Portuguese', () => {
  it('a second pilot on the platform is a conflict (409)', async () => {
    await criar(admin, corpoDe([{ clienteId: a.id, maquinaId: null }]));
    const r = await criar(admin, corpoDe([{ clienteId: b.id, maquinaId: null }], { versaoId: await publicarVersao('0.8.0') }));
    expect(r.statusCode).toBe(409);
    expect(r.body).toContain('Já existe um piloto nesta plataforma.');
  });

  it('a version that is not newer than the stable one is refused (422)', async () => {
    const r = await criar(admin, corpoDe([{ clienteId: a.id, maquinaId: null }], { versaoId: v06 }));
    expect(r.statusCode).toBe(422);
    expect(r.body).toContain('A versão do piloto precisa ser mais nova que a estável.');
  });

  it('an unknown version is 404, and a machine that is not of the customer is 422', async () => {
    const x = await criar(admin, corpoDe([{ clienteId: a.id, maquinaId: null }], { versaoId: '5b6f8c1e-0a7d-4c3e-9d4a-1f2e3a4b5c6d' }));
    expect(x.statusCode).toBe(404);
    const m = await maquinaAtualizada(a);
    const y = await criar(admin, corpoDe([{ clienteId: b.id, maquinaId: m }]));
    expect(y.statusCode).toBe(422);
    expect(y.body).toContain('não pertence');
  });

  it('an unknown pilot is 404', async () => {
    const r = await post(t.app, '/api/agente/pilotos/5b6f8c1e-0a7d-4c3e-9d4a-1f2e3a4b5c6d/encerrar', { motivo: 'não existe' }, admin);
    expect(r.statusCode).toBe(404);
  });

  it('refuses a body with an extra field, no targets and a bad id (400)', async () => {
    expect((await criar(admin, corpoDe([{ clienteId: a.id, maquinaId: null }], { extra: 1 }))).statusCode).toBe(400);
    expect((await criar(admin, corpoDe([]))).statusCode).toBe(400);
    expect((await post(t.app, '/api/agente/pilotos/nao-e-uuid/encerrar', { motivo: 'qualquer coisa' }, admin)).statusCode).toBe(400);
  });
});

describe('who can use it', () => {
  it('the manager and the technician get 403 on every route, and without login it is 401', async () => {
    const gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
    const tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
    const id = '5b6f8c1e-0a7d-4c3e-9d4a-1f2e3a4b5c6d';
    for (const c of [gestor, tecnico]) {
      expect((await get(t.app, '/api/agente/pilotos', c)).statusCode).toBe(403);
      expect((await criar(c, corpoDe([{ clienteId: a.id, maquinaId: null }]))).statusCode).toBe(403);
      for (const acao of ['retomar', 'promover', 'encerrar']) {
        expect((await post(t.app, `/api/agente/pilotos/${id}/${acao}`, { motivo: 'sem permissão' }, c)).statusCode).toBe(403);
      }
    }
    expect((await get(t.app, '/api/agente/pilotos')).statusCode).toBe(401);
  });
});
