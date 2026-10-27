// MANDATORY isolation tests for the QR code of a machine (stage 6): no route opens a machine without a session; a person reads a code only
// for a machine they may see; only the team that edits machines makes or replaces one.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { criarAppTeste, type AppTeste } from './helpers/app.js';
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

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

let a: Awaited<ReturnType<typeof criarCliente>>;
let b: Awaited<ReturnType<typeof criarCliente>>;
let gestor: Awaited<ReturnType<typeof criarUsuario>>;
beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  gestor = await criarUsuario({ perfis: ['gestor'] });
  for (const [c, nome, token] of [
    [a, 'A1', 'a'.repeat(22)],
    [b, 'B1', 'b'.repeat(22)],
  ] as const) {
    const m = await criarMaquina(c, { nome });
    await owner.pool.query(
      `insert into maquina_qr (maquina_id, cliente_id, token, gerado_por_id) values ($1, $2, $3, $4)`,
      [m.id, c.id, token, gestor.id],
    );
  }
});

const tokens = (usuarioId: string) =>
  comoApp(usuarioId, async (tx) =>
    (
      await tx.execute<{ token: string }>(sql`select token from maquina_qr order by token`)
    ).rows.map((r) => r.token),
  );

describe('nenhuma rota abre uma máquina sem sessão', () => {
  it('todas as rotas do QR code exigem login (nenhuma é pública nem do agente)', () => {
    const rotas = t.app.rotasRegistradas.filter(
      (r) => /\/qr(\/|$)/.test(r.url) && r.metodo !== 'HEAD',
    );
    expect(rotas.map((r) => `${r.metodo} ${r.url}`).sort()).toEqual([
      'GET /api/maquinas/:id/qr',
      'GET /api/qr/:token',
      'POST /api/maquinas/:id/qr',
    ]);
    for (const r of rotas) expect(['publico', 'agente'], r.url).not.toContain(r.acesso.tipo);
  });
});

describe('quem lê e quem escreve o código', () => {
  it('o técnico lê só os códigos dos clientes da carteira; o gestor, todos', async () => {
    const doA = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    expect(await tokens(doA.id)).toEqual(['a'.repeat(22)]);
    const sem = await criarUsuario({ perfis: ['tecnico'] });
    expect(await tokens(sem.id)).toEqual([]);
    expect((await tokens(gestor.id)).length).toBe(2);
  });

  it('o usuário do cliente lê só o código de uma máquina que ele pode ver (unidade liberada), nunca o de outro cliente', async () => {
    const comUnidade = await criarUsuario({
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    expect(await tokens(comUnidade.id)).toEqual(['a'.repeat(22)]);
    const semUnidade = await criarUsuario({ perfis: ['cliente'], clientes: [a.id] });
    expect(await tokens(semUnidade.id)).toEqual([]);
  });

  it('o cliente não cria nem troca código; ninguém apaga; o aplicativo não muda a que máquina o código pertence', async () => {
    const c = await criarUsuario({
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    await comoApp(c.id, (tx) => tx.execute(sql`update maquina_qr set token = ${'z'.repeat(22)}`));
    expect(await tokens(gestor.id)).toEqual(['a'.repeat(22)].concat(['b'.repeat(22)]));
    const tecnico = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    for (const u of [c, tecnico, gestor]) {
      expect(
        await erroDoBanco(comoApp(u.id, (tx) => tx.execute(sql`delete from maquina_qr`))),
      ).toMatch(/permission denied/i);
    }
    for (const coluna of ['maquina_id', 'cliente_id']) {
      expect(
        await erroDoBanco(
          comoApp(gestor.id, (tx) =>
            tx.execute(sql.raw(`update maquina_qr set ${coluna} = ${coluna}`)),
          ),
        ),
        coluna,
      ).toMatch(/permission denied/i);
    }
  });
});
