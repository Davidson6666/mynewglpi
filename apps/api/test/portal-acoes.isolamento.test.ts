// MANDATORY isolation tests for the customer actions (docs/etapa-4.md, step 9): comment,
// confirm and "O problema continua". Confirming a ticket changes the record of a unit, so who
// may act is tested exhaustively: the requester and the customer manager (unit released).
// Everyone else gets the SAME 404 as for a ticket that does not exist, and nothing changes.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditoria,
  chamadoComentarios,
  chamadoEventos,
  chamados,
  notificacoes,
  unidades,
  usuarios,
} from '../src/db/schema.js';
import { criarAppTeste, get, post, usuarioLogado, type AppTeste } from './helpers/app.js';
import { criarChamado, criarCliente, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});
beforeEach(limparBanco);

const DESCONHECIDO = '99999999-9999-4999-8999-999999999999';
const NAO_ENCONTRADO = { mensagem: 'Não encontramos o que você procurou.' };

async function resolvido(
  c: { id: string },
  extra: Partial<typeof chamados.$inferInsert> & { unidadeId: string | null },
) {
  const ch = await criarChamado({ id: c.id, unidadeId: extra.unidadeId ?? '' }, extra);
  await owner.db.update(chamados).set({ status: 'em_atendimento' }).where(eq(chamados.id, ch.id));
  await owner.db
    .update(chamados)
    .set({
      status: 'resolvido',
      resumoSolucao: 'Resolvido',
      resolvidoEm: new Date(),
      prazoConfirmacao: new Date(Date.now() + 3 * 86_400_000),
    })
    .where(eq(chamados.id, ch.id));
  return ch;
}

async function cenario() {
  const a = await criarCliente('Hospital A');
  const [u2] = await owner.db
    .insert(unidades)
    .values({ clienteId: a.id, nome: 'Filial sem acesso' })
    .returning();
  const b = await criarCliente('Advocacia B');
  const na1 = [{ clienteId: a.id, unidadeId: a.unidadeId }];
  const comum = await usuarioLogado(t.app, {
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
  const donoB = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [b.id],
    unidades: [{ clienteId: b.id, unidadeId: b.unidadeId }],
  });
  const tec = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] });
  await owner.db
    .update(usuarios)
    .set({ nome: 'Carlos Silva' })
    .where(eq(usuarios.id, tec.usuario.id));

  const doComum = await resolvido(a, {
    unidadeId: a.unidadeId,
    solicitanteId: comum.usuario.id,
    responsavelId: tec.usuario.id,
  });
  const doColega = await resolvido(a, {
    unidadeId: a.unidadeId,
    solicitanteId: colega.usuario.id,
    responsavelId: tec.usuario.id,
  });
  const naFilial = await resolvido(a, {
    unidadeId: u2!.id,
    solicitanteId: comum.usuario.id,
    responsavelId: tec.usuario.id,
  });
  const semUnidade = await resolvido(a, {
    unidadeId: null,
    solicitanteId: colega.usuario.id,
    responsavelId: tec.usuario.id,
  });
  const doB = await resolvido(b, { unidadeId: b.unidadeId, solicitanteId: donoB.usuario.id });
  return { a, b, comum, colega, gestor, donoB, tec, doComum, doColega, naFilial, semUnidade, doB };
}
type Cen = Awaited<ReturnType<typeof cenario>>;

const ACOES = [
  { nome: 'comentar', rota: 'comentarios', corpo: { texto: 'Mensagem de teste' } },
  { nome: 'confirmar', rota: 'confirmar', corpo: {} },
  { nome: 'reabrir', rota: 'reabrir', corpo: { descricao: 'O problema continua acontecendo.' } },
] as const;

const agir = (cookies: Record<string, string>, id: string, a: (typeof ACOES)[number]) =>
  post(t.app, `/api/portal/chamados/${id}/${a.rota}`, a.corpo, cookies);

/** Everything an action could touch, to prove a refused action changed nothing. */
async function retrato() {
  return JSON.stringify({
    status: (await owner.db.select().from(chamados))
      .map((c) => [c.id, c.status, c.reaberturas])
      .sort(),
    comentarios: (await owner.db.select().from(chamadoComentarios)).length,
    eventos: (await owner.db.select().from(chamadoEventos)).length,
    avisos: (await owner.db.select().from(notificacoes)).length,
    acoesAuditadas: (await owner.db.select().from(auditoria)).filter((x) =>
      ['chamado_comentado', 'chamado_confirmado', 'chamado_reaberto'].includes(x.acao),
    ).length,
  });
}

describe('who may act: the requester and the customer manager (unit released)', () => {
  it('a common user acts on own ticket; the manager acts on a colleague ticket of a released unit', async () => {
    const c = await cenario();
    for (const a of ACOES) {
      const proprio = await resolvido(c.a, {
        unidadeId: c.a.unidadeId,
        solicitanteId: c.comum.usuario.id,
        responsavelId: c.tec.usuario.id,
      });
      expect((await agir(c.comum.cookies, proprio.id, a)).statusCode, `${a.nome} own`).toBeLessThan(
        300,
      );
      const doOutro = await resolvido(c.a, {
        unidadeId: c.a.unidadeId,
        solicitanteId: c.colega.usuario.id,
        responsavelId: c.tec.usuario.id,
      });
      expect(
        (await agir(c.gestor.cookies, doOutro.id, a)).statusCode,
        `${a.nome} manager`,
      ).toBeLessThan(300);
    }
  });
});

describe('everyone else gets the same 404, and nothing changes', () => {
  const casos: [
    string,
    (c: Cen) => { cookies: Record<string, string> },
    (c: Cen) => { id: string },
  ][] = [
    ['common user, colleague ticket', (c) => c.comum, (c) => c.doColega],
    ['common user, ticket of a unit not released', (c) => c.comum, (c) => c.naFilial],
    ['common user, ticket of another customer', (c) => c.comum, (c) => c.doB],
    ['common user, ticket without unit of a colleague', (c) => c.comum, (c) => c.semUnidade],
    ['manager, ticket of a unit not released', (c) => c.gestor, (c) => c.naFilial],
    ['manager, ticket without unit of a colleague', (c) => c.gestor, (c) => c.semUnidade],
    ['manager, ticket of another customer', (c) => c.gestor, (c) => c.doB],
    ['other customer, ticket of this customer', (c) => c.donoB, (c) => c.doComum],
  ];

  for (const a of ACOES) {
    for (const [nome, quem, alvo] of casos) {
      it(`${a.nome}: ${nome}`, async () => {
        const c = await cenario();
        const inexistente = await agir(quem(c).cookies, DESCONHECIDO, a);
        expect(inexistente.statusCode).toBe(404);
        const antes = await retrato();
        const r = await agir(quem(c).cookies, alvo(c).id, a);
        expect(r.statusCode).toBe(404);
        expect(r.json()).toEqual(NAO_ENCONTRADO);
        // Identical to a ticket that does not exist: no way to tell them apart.
        expect(r.body).toBe(inexistente.body);
        const depois = JSON.parse(await retrato());
        const antesObj = JSON.parse(antes);
        // The only difference allowed is the audit of the denied attempt on an existing ticket.
        expect(depois).toEqual(antesObj);
      });
    }
  }

  it('the denied attempt on a ticket that exists is audited; on a missing one it is not', async () => {
    const c = await cenario();
    await agir(c.comum.cookies, DESCONHECIDO, ACOES[1]);
    expect(
      (await owner.db.select().from(auditoria)).filter((x) => x.acao === 'acesso_negado'),
    ).toEqual([]);
    await agir(c.comum.cookies, c.doColega.id, ACOES[1]);
    const negados = (await owner.db.select().from(auditoria)).filter(
      (x) => x.acao === 'acesso_negado',
    );
    expect(negados).toHaveLength(1);
    expect(negados[0]).toMatchObject({ usuarioId: c.comum.usuario.id, entidadeId: c.doColega.id });
  });
});

describe('the rest of the access rules', () => {
  it('the store team, anonymous and deactivated users cannot use the actions', async () => {
    const c = await cenario();
    const admin = await usuarioLogado(t.app, { perfis: ['admin'] });
    for (const a of ACOES) {
      for (const equipe of [c.tec, admin]) {
        expect((await agir(equipe.cookies, c.doComum.id, a)).statusCode, `${a.nome} team`).toBe(
          403,
        );
      }
      expect((await agir({}, c.doComum.id, a)).statusCode, `${a.nome} anonymous`).toBe(401);
    }
    await owner.db
      .update(usuarios)
      .set({ ativo: false })
      .where(eq(usuarios.id, c.comum.usuario.id));
    for (const a of ACOES) {
      expect(
        (await agir(c.comum.cookies, c.doComum.id, a)).statusCode,
        `${a.nome} deactivated`,
      ).toBe(401);
    }
    expect(
      (await owner.db.select().from(chamados).where(eq(chamados.id, c.doComum.id)))[0]?.status,
    ).toBe('resolvido');
  });

  it('a customer cannot confirm or reopen by changing the ticket through other routes', async () => {
    const c = await cenario();
    for (const [metodo, url] of [
      ['PUT', `/api/chamados/${c.doComum.id}/confirmar`],
      ['POST', `/api/chamados/${c.doComum.id}/confirmar`],
      ['POST', `/api/chamados/${c.doComum.id}/reabrir`],
      ['POST', `/api/chamados/${c.doComum.id}/comentarios`],
    ] as const) {
      const r = await t.app.inject({
        method: metodo,
        url,
        payload: { texto: 'x', motivo: 'xxxxxxxxxxxx', observacao: 'x', interno: false },
        cookies: c.comum.cookies,
        headers: { origin: 'http://localhost:5173' },
      });
      expect(r.statusCode, `${metodo} ${url}`).toBe(404);
    }
    expect(
      (await owner.db.select().from(chamados).where(eq(chamados.id, c.doComum.id)))[0]?.status,
    ).toBe('resolvido');
  });

  it('a reopened ticket of the customer is still hidden from everyone who could not see it', async () => {
    const c = await cenario();
    const r = await post(
      t.app,
      `/api/portal/chamados/${c.doComum.id}/reabrir`,
      { descricao: 'Continua sem funcionar.' },
      c.comum.cookies,
    );
    expect(r.statusCode).toBe(200);
    expect(
      (await get(t.app, `/api/portal/chamados/${c.doComum.id}`, c.colega.cookies)).statusCode,
    ).toBe(404);
    expect(
      (await get(t.app, `/api/portal/chamados/${c.doComum.id}`, c.donoB.cookies)).statusCode,
    ).toBe(404);
  });
});
