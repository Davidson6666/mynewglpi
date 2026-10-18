// MANDATORY isolation tests (docs/etapa-4.md, David 2026-10-18): the NEW ticket opened by "O
// problema continua" after 7 days belongs to whoever clicked (the database requires the requester
// to be the user), but the ORIGINAL requester, of the whole chain of continuations, must follow
// it too, besides the customer manager. The unit rule still applies, and nobody else sees it.
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { chamadoComentarios, chamados, usuarioClienteUnidades } from '../src/db/schema.js';
import { criarAppTeste, get, post, usuarioLogado, type AppTeste } from './helpers/app.js';
import {
  comoApp,
  criarChamado,
  criarCliente,
  encerrarConexoes,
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
beforeEach(limparBanco);

const DIA = 86_400_000;

async function cenario() {
  const a = await criarCliente('Hospital A');
  const b = await criarCliente('Advocacia B');
  const na1 = [{ clienteId: a.id, unidadeId: a.unidadeId }];
  const original = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: na1,
  });
  const colega = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: na1,
  });
  const gestor = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: na1,
    gestorCliente: true,
  });
  const outroGestor = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: na1,
    gestorCliente: true,
  });
  const donoB = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [b.id],
    unidades: [{ clienteId: b.id, unidadeId: b.unidadeId }],
  });
  return { a, b, original, colega, gestor, outroGestor, donoB };
}
type Cen = Awaited<ReturnType<typeof cenario>>;

/** A ticket of `solicitanteId`, closed `fechadoHa` ms ago. */
async function fechado(x: Cen, solicitanteId: string, fechadoHa = 9 * DIA, extra: object = {}) {
  const ch = await criarChamado(x.a, { solicitanteId, titulo: 'Impressora parada', ...extra });
  await owner.db.update(chamados).set({ status: 'em_atendimento' }).where(eq(chamados.id, ch.id));
  await owner.db
    .update(chamados)
    .set({
      status: 'resolvido',
      resumoSolucao: 'ok',
      resolvidoEm: new Date(),
      prazoConfirmacao: new Date(Date.now() + DIA),
    })
    .where(eq(chamados.id, ch.id));
  await owner.db
    .update(chamados)
    .set({ status: 'fechado', fechadoEm: new Date(Date.now() - fechadoHa) })
    .where(eq(chamados.id, ch.id));
  return ch;
}

const reabrir = async (quem: { cookies: Record<string, string> }, id: string) => {
  const r = await post(
    t.app,
    `/api/portal/chamados/${id}/reabrir`,
    { descricao: 'O problema voltou a acontecer.' },
    quem.cookies,
  );
  expect(r.statusCode).toBe(200);
  expect(r.json().novo).toBe(true);
  return r.json().id as string;
};
const abre = async (quem: { cookies: Record<string, string> }, id: string) =>
  (await get(t.app, `/api/portal/chamados/${id}`, quem.cookies)).statusCode;

describe('the manager reopens a colleague ticket after 7 days', () => {
  it("the new ticket is the manager's, and the original requester follows it too (both views)", async () => {
    const x = await cenario();
    const antigo = await fechado(x, x.original.usuario.id);
    const novoId = await reabrir(x.gestor, antigo.id);

    const novo = (await owner.db.select().from(chamados).where(eq(chamados.id, novoId)))[0]!;
    expect(novo).toMatchObject({ solicitanteId: x.gestor.usuario.id, chamadoOrigemId: antigo.id });

    // View 1: the manager who clicked.
    expect(await abre(x.gestor, novoId)).toBe(200);
    const doGestor = (await get(t.app, '/api/portal/chamados', x.gestor.cookies)).json();
    expect(doGestor.map((c: { id: string }) => c.id)).toContain(novoId);

    // View 2: the original requester, who is not the requester of the new ticket.
    expect(await abre(x.original, novoId)).toBe(200);
    const doOriginal = (await get(t.app, '/api/portal/chamados', x.original.cookies)).json();
    expect(doOriginal.map((c: { id: string }) => c.id)).toContain(novoId);
    const detalhe = (await get(t.app, `/api/portal/chamados/${novoId}`, x.original.cookies)).json();
    expect(detalhe.origem).toMatchObject({ id: antigo.id });
    const inicio = (await get(t.app, '/api/portal/inicio', x.original.cookies)).json();
    expect(
      [...inicio.precisaDeAcao, ...inicio.emAndamento].map((c: { id: string }) => c.id),
    ).toContain(novoId);

    // And the old ticket shows the continuation to its requester.
    const velho = (
      await get(t.app, `/api/portal/chamados/${antigo.id}`, x.original.cookies)
    ).json();
    expect(velho.continuacoes.map((c: { id: string }) => c.id)).toEqual([novoId]);
  });

  it('the original requester can also comment and confirm on the new ticket', async () => {
    const x = await cenario();
    const antigo = await fechado(x, x.original.usuario.id);
    const novoId = await reabrir(x.gestor, antigo.id);
    const c = await post(
      t.app,
      `/api/portal/chamados/${novoId}/comentarios`,
      { texto: 'Sou eu, o dono do problema.' },
      x.original.cookies,
    );
    expect(c.statusCode).toBe(201);
    await owner.db
      .update(chamados)
      .set({ status: 'em_atendimento' })
      .where(eq(chamados.id, novoId));
    await owner.db
      .update(chamados)
      .set({
        status: 'resolvido',
        resumoSolucao: 'ok',
        resolvidoEm: new Date(),
        prazoConfirmacao: new Date(Date.now() + DIA),
      })
      .where(eq(chamados.id, novoId));
    const confirma = await post(
      t.app,
      `/api/portal/chamados/${novoId}/confirmar`,
      {},
      x.original.cookies,
    );
    expect(confirma.statusCode).toBe(204);
    expect((await owner.db.select().from(chamados).where(eq(chamados.id, novoId)))[0]?.status).toBe(
      'fechado',
    );
  });

  it('a colleague with no relation, another customer and everybody else still get the same 404', async () => {
    const x = await cenario();
    const antigo = await fechado(x, x.original.usuario.id);
    const novoId = await reabrir(x.gestor, antigo.id);
    const inexistente = await get(
      t.app,
      '/api/portal/chamados/77777777-7777-4777-8777-777777777777',
      x.colega.cookies,
    );
    for (const quem of [x.colega, x.donoB]) {
      const r = await get(t.app, `/api/portal/chamados/${novoId}`, quem.cookies);
      expect(r.statusCode).toBe(404);
      expect(r.body).toBe(inexistente.body);
      const lista = (await get(t.app, '/api/portal/chamados', quem.cookies)).json();
      expect(lista.map((c: { id: string }) => c.id)).not.toContain(novoId);
      for (const [rota, corpo] of [
        ['comentarios', { texto: 'Posso?' }],
        ['confirmar', {}],
        ['reabrir', { descricao: 'Isto não é meu chamado.' }],
      ] as const) {
        expect(
          (await post(t.app, `/api/portal/chamados/${novoId}/${rota}`, corpo, quem.cookies))
            .statusCode,
          rota,
        ).toBe(404);
      }
    }
    // The colleague cannot see the old ticket either, so the link never leaks it.
    expect(await abre(x.colega, antigo.id)).toBe(404);
  });
});

describe('a chain of continuations: the requester of ANY ticket of the chain follows the last one', () => {
  it('two reopenings by two managers: the first requester still sees the last ticket', async () => {
    const x = await cenario();
    const t0 = await fechado(x, x.original.usuario.id);
    const n1 = await reabrir(x.gestor, t0.id);
    // The first continuation is solved and closed 9 days ago, and reopened by another manager.
    await owner.db.update(chamados).set({ status: 'em_atendimento' }).where(eq(chamados.id, n1));
    await owner.db
      .update(chamados)
      .set({
        status: 'resolvido',
        resumoSolucao: 'ok',
        resolvidoEm: new Date(),
        prazoConfirmacao: new Date(Date.now() + DIA),
      })
      .where(eq(chamados.id, n1));
    await owner.db
      .update(chamados)
      .set({ status: 'fechado', fechadoEm: new Date(Date.now() - 9 * DIA) })
      .where(eq(chamados.id, n1));
    const n2 = await reabrir(x.outroGestor, n1);

    const ultimo = (await owner.db.select().from(chamados).where(eq(chamados.id, n2)))[0]!;
    expect(ultimo.solicitanteId).toBe(x.outroGestor.usuario.id);
    // The requester of the FIRST ticket and the one who clicked the first time both follow it.
    expect(await abre(x.original, n2)).toBe(200);
    expect(await abre(x.gestor, n2)).toBe(200);
    expect(await abre(x.outroGestor, n2)).toBe(200);
    expect(await abre(x.colega, n2)).toBe(404);
    expect(await abre(x.donoB, n2)).toBe(404);
  });
});

describe('the unit rule still applies, in the database too', () => {
  it('the original requester loses the new ticket if the unit is no longer released to them', async () => {
    const x = await cenario();
    const antigo = await fechado(x, x.original.usuario.id);
    const novoId = await reabrir(x.gestor, antigo.id);
    expect(await abre(x.original, novoId)).toBe(200);
    await owner.db
      .delete(usuarioClienteUnidades)
      .where(and(eq(usuarioClienteUnidades.usuarioId, x.original.usuario.id)));
    expect(await abre(x.original, novoId)).toBe(404);
    expect(await abre(x.gestor, novoId)).toBe(200);
  });

  it('row level security agrees with the API (no API in the way)', async () => {
    const x = await cenario();
    const antigo = await fechado(x, x.original.usuario.id);
    const novoId = await reabrir(x.gestor, antigo.id);
    const ve = async (usuarioId: string) =>
      (await comoApp(usuarioId, (tx) => tx.select({ id: chamados.id }).from(chamados))).map(
        (c) => c.id,
      );
    expect(await ve(x.original.usuario.id)).toContain(novoId);
    expect(await ve(x.gestor.usuario.id)).toContain(novoId);
    expect(await ve(x.colega.usuario.id)).not.toContain(novoId);
    expect(await ve(x.donoB.usuario.id)).not.toContain(novoId);
    // Comments follow the same visibility.
    await post(
      t.app,
      `/api/portal/chamados/${novoId}/comentarios`,
      { texto: 'Visível ao solicitante original.' },
      x.gestor.cookies,
    );
    const comentarios = async (usuarioId: string) =>
      (await comoApp(usuarioId, (tx) => tx.select().from(chamadoComentarios))).filter(
        (c) => c.chamadoId === novoId,
      );
    expect(await comentarios(x.original.usuario.id)).toHaveLength(1);
    expect(await comentarios(x.colega.usuario.id)).toHaveLength(0);
  });
});
