// MANDATORY isolation tests, step 11 (docs/etapa-4.md): the portal bell, its unread counter and
// the e-mail preferences never cross customers, in the API and in the database (RLS and grants).
// Two customers live in the same test, with notices of their own.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AvisosPortal } from '@glpi/shared';
import { notificacoes, preferenciasAviso, usuarioClienteUnidades } from '../src/db/schema.js';
import { ORIGEM, criarAppTeste, get, post, usuarioLogado, type AppTeste } from './helpers/app.js';
import {
  comoApp,
  criarChamado,
  criarCliente,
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
beforeEach(limparBanco);

const INEXISTENTE = '66666666-6666-4666-8666-666666666666';

async function cenario() {
  const a = await criarCliente('Hospital A');
  const b = await criarCliente('Advocacia B');
  const donoA = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
  });
  const donoB = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [b.id],
    unidades: [{ clienteId: b.id, unidadeId: b.unidadeId }],
  });
  const tecA = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] });
  const tecB = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [b.id] });
  const chA = await criarChamado(a, { solicitanteId: donoA.usuario.id });
  const chB = await criarChamado(b, { solicitanteId: donoB.usuario.id });
  // The team acts on both tickets: one notice each.
  await post(t.app, `/api/chamados/${chA.id}/assumir`, {}, tecA.cookies);
  await post(t.app, `/api/chamados/${chB.id}/assumir`, {}, tecB.cookies);
  return { a, b, donoA, donoB, chA, chB };
}

const sino = async (quem: { cookies: Record<string, string> }) =>
  (await get(t.app, '/api/portal/avisos', quem.cookies)).json() as AvisosPortal;
const meus = async (usuarioId: string) =>
  (await owner.db.select().from(notificacoes)).filter(
    (n) => n.destinatarioId === usuarioId && n.canal === 'painel',
  );

describe('the bell and its counter', () => {
  it('each customer sees only their own notices; the counter never counts the other customer', async () => {
    const x = await cenario();
    const a = await sino(x.donoA);
    const b = await sino(x.donoB);
    expect(a.naoLidos).toBe(1);
    expect(b.naoLidos).toBe(1);
    expect(a.avisos.map((n) => n.chamadoId)).toEqual([x.chA.id]);
    expect(b.avisos.map((n) => n.chamadoId)).toEqual([x.chB.id]);
    // More activity for B moves only B's counter.
    const tecB = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [x.b.id] });
    await post(
      t.app,
      `/api/chamados/${x.chB.id}/comentarios`,
      { texto: 'Olá', interno: false },
      tecB.cookies,
    );
    expect((await sino(x.donoA)).naoLidos).toBe(1);
    expect((await sino(x.donoB)).naoLidos).toBe(2);
    // Nothing of B in A's response, not even by number.
    const corpoA = await get(t.app, '/api/portal/avisos', x.donoA.cookies);
    expect(corpoA.body).not.toContain(x.chB.id);
  });

  it('marking all as read changes only the own notices', async () => {
    const x = await cenario();
    expect((await post(t.app, '/api/portal/avisos/lidas', {}, x.donoA.cookies)).statusCode).toBe(
      204,
    );
    expect((await sino(x.donoA)).naoLidos).toBe(0);
    expect((await sino(x.donoB)).naoLidos).toBe(1);
    expect((await meus(x.donoB.usuario.id)).every((n) => n.lidaEm === null)).toBe(true);
  });

  it("another customer's notice answers like an unknown one, and stays untouched", async () => {
    const x = await cenario();
    const deB = (await meus(x.donoB.usuario.id))[0]!;
    const desconhecido = await post(
      t.app,
      `/api/portal/avisos/${INEXISTENTE}/lida`,
      {},
      x.donoA.cookies,
    );
    const alheio = await post(t.app, `/api/portal/avisos/${deB.id}/lida`, {}, x.donoA.cookies);
    expect(desconhecido.statusCode).toBe(404);
    expect(alheio.statusCode).toBe(404);
    expect(alheio.body).toBe(desconhecido.body);
    expect((await meus(x.donoB.usuario.id))[0]?.lidaEm).toBeNull();
    // The owner can mark it, and marking twice is harmless.
    const meu = (await meus(x.donoA.usuario.id))[0]!;
    expect(
      (await post(t.app, `/api/portal/avisos/${meu.id}/lida`, {}, x.donoA.cookies)).statusCode,
    ).toBe(204);
    expect(
      (await post(t.app, `/api/portal/avisos/${meu.id}/lida`, {}, x.donoA.cookies)).statusCode,
    ).toBe(204);
    expect((await sino(x.donoA)).avisos[0]?.lido).toBe(true);
  });

  it('a notice about a ticket the user can no longer see disappears from the list AND from the counter', async () => {
    const x = await cenario();
    expect((await sino(x.donoA)).naoLidos).toBe(1);
    await owner.db
      .delete(usuarioClienteUnidades)
      .where(eq(usuarioClienteUnidades.usuarioId, x.donoA.usuario.id));
    const depois = await sino(x.donoA);
    expect(depois).toEqual({ naoLidos: 0, avisos: [] });
  });

  it('team notices (panel of the team) are not in the customer bell, and the team routes are closed to customers', async () => {
    const x = await cenario();
    const equipe = await usuarioLogado(t.app, { perfis: ['gestor'] });
    await owner.db.insert(notificacoes).values({
      destinatarioId: x.donoA.usuario.id,
      clienteId: x.a.id,
      canal: 'painel',
      tipo: 'sla_estourado',
      referenciaId: x.chA.id,
      status: 'enviada',
    });
    const { avisos } = await sino(x.donoA);
    expect(avisos.map((n) => n.tipo)).toEqual(['status_alterado']); // the SLA notice is not a customer notice
    expect((await get(t.app, '/api/portal/avisos', equipe.cookies)).statusCode).toBe(403);
    expect((await get(t.app, '/api/portal/avisos')).statusCode).toBe(401);
    // The old team routes stay closed to customers (same answer as an unknown route).
    const desconhecida = await get(t.app, '/api/nao-existe', x.donoA.cookies);
    const notifEquipe = await get(t.app, '/api/notificacoes', x.donoA.cookies);
    expect(notifEquipe.statusCode).toBe(404);
    expect(notifEquipe.body).toBe(desconhecida.body);
  });
});

describe('row level security and grants (no API in the way)', () => {
  it('a customer reads only their own notices at the database', async () => {
    const x = await cenario();
    const ve = async (usuarioId: string) =>
      (
        await comoApp(usuarioId, (tx) =>
          tx.select({ id: notificacoes.id, dest: notificacoes.destinatarioId }).from(notificacoes),
        )
      ).map((n) => n.dest);
    expect(new Set(await ve(x.donoA.usuario.id))).toEqual(new Set([x.donoA.usuario.id]));
    expect(new Set(await ve(x.donoB.usuario.id))).toEqual(new Set([x.donoB.usuario.id]));
  });

  it("a customer cannot mark another customer's notice as read, nor change any column but the read mark", async () => {
    const x = await cenario();
    const deB = (await meus(x.donoB.usuario.id))[0]!;
    const alheio = await comoApp(x.donoA.usuario.id, (tx) =>
      tx
        .update(notificacoes)
        .set({ lidaEm: new Date() })
        .where(eq(notificacoes.id, deB.id))
        .returning({ id: notificacoes.id }),
    );
    expect(alheio).toEqual([]);
    const meu = (await meus(x.donoA.usuario.id))[0]!;
    for (const mudanca of [
      { status: 'falhou' as const },
      { destinatarioId: x.donoB.usuario.id },
      { tipo: 'chamado_critico' as const },
      { canal: 'telegram' as const },
    ]) {
      const msg = await erroDoBanco(
        comoApp(x.donoA.usuario.id, (tx) =>
          tx.update(notificacoes).set(mudanca).where(eq(notificacoes.id, meu.id)),
        ),
      );
      expect(msg, JSON.stringify(mudanca)).toMatch(/permission denied/i);
    }
  });

  it('a customer cannot create a notice for another customer or for themselves', async () => {
    const x = await cenario();
    for (const destino of [x.donoB.usuario.id, x.donoA.usuario.id]) {
      const msg = await erroDoBanco(
        comoApp(x.donoA.usuario.id, (tx) =>
          tx.insert(notificacoes).values({
            destinatarioId: destino,
            clienteId: x.a.id,
            canal: 'painel',
            tipo: 'status_alterado',
            referenciaId: x.chA.id,
            status: 'enviada',
          }),
        ),
      );
      expect(msg).toMatch(/row-level security/i);
    }
  });

  it('preferences: each customer reads and writes only their own row, at the database too', async () => {
    const x = await cenario();
    await comoApp(x.donoA.usuario.id, (tx) =>
      tx
        .insert(preferenciasAviso)
        .values({ usuarioId: x.donoA.usuario.id, emailStatus: false, emailResposta: false }),
    );
    // B sees nothing of A, cannot create a row for A, and cannot change A's row.
    expect(await comoApp(x.donoB.usuario.id, (tx) => tx.select().from(preferenciasAviso))).toEqual(
      [],
    );
    const criar = await erroDoBanco(
      comoApp(x.donoB.usuario.id, (tx) =>
        tx.insert(preferenciasAviso).values({ usuarioId: x.donoA.usuario.id }),
      ),
    );
    expect(criar).toMatch(/row-level security/i);
    const alterar = await comoApp(x.donoB.usuario.id, (tx) =>
      tx
        .update(preferenciasAviso)
        .set({ emailStatus: true })
        .where(eq(preferenciasAviso.usuarioId, x.donoA.usuario.id))
        .returning(),
    );
    expect(alterar).toEqual([]);
    expect((await owner.db.select().from(preferenciasAviso))[0]).toMatchObject({
      emailStatus: false,
    });
  });

  it('through the API: B saving preferences never changes A, and A keeps the own choice', async () => {
    const x = await cenario();
    const salvar = (quem: { cookies: Record<string, string> }, corpo: object) =>
      t.app.inject({
        method: 'PUT',
        url: '/api/portal/preferencias-aviso',
        payload: corpo,
        cookies: quem.cookies,
        headers: { origin: ORIGEM },
      });
    await salvar(x.donoA, { emailStatus: false, emailResposta: false, avisosEquipe: false });
    await salvar(x.donoB, { emailStatus: true, emailResposta: true, avisosEquipe: false });
    expect((await get(t.app, '/api/portal/preferencias-aviso', x.donoA.cookies)).json()).toEqual({
      emailStatus: false,
      emailResposta: false,
      avisosEquipe: false,
    });
    expect((await get(t.app, '/api/portal/preferencias-aviso', x.donoB.cookies)).json()).toEqual({
      emailStatus: true,
      emailResposta: true,
      avisosEquipe: false,
    });
  });
});
