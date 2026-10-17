// MANDATORY isolation tests for attachments through the API (docs/etapa-4.md, criteria 1, 2
// and 3 applied to files): other customer, unit not released, colleague, technician outside
// the portfolio. A denied attachment answers exactly like one that does not exist.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditoria, unidades } from '../src/db/schema.js';
import { cenarioAnexos, rodarVerificacao } from './helpers/anexos.js';
import {
  criarAppTeste,
  enviarArquivo,
  get,
  post,
  usuarioLogado,
  type AppTeste,
} from './helpers/app.js';
import { criarChamado, criarCliente, encerrarConexoes, limparBanco, owner } from './helpers/db.js';
import { BASE, montarPdf } from './helpers/pdf.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste({ envioAnexos: true });
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});
beforeEach(limparBanco);

const IGUAL_A_INEXISTENTE = { mensagem: 'Não encontramos o que você procurou.' };

async function enviarAprovado(
  ch: { id: string },
  cookies: Record<string, string>,
): Promise<string> {
  const r = await enviarArquivo(
    t.app,
    `/api/chamados/${ch.id}/anexos`,
    cookies,
    'nota.pdf',
    montarPdf(BASE),
  );
  expect(r.statusCode).toBe(201);
  await rodarVerificacao();
  return r.json<{ id: string }>().id;
}

/** Customer A (ticket opened by `dono`, approved attachment) and customer B (same, own). */
async function dois() {
  const a = await cenarioAnexos(t);
  const idA = await enviarAprovado(a.ch, a.dono.cookies);
  const cB = await criarCliente('Advocacia B');
  const donoB = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [cB.id],
    unidades: [{ clienteId: cB.id, unidadeId: cB.unidadeId }],
  });
  const chB = await criarChamado(cB, { solicitanteId: donoB.usuario.id });
  const idB = await enviarAprovado(chB, donoB.cookies);
  return { a, idA, cB, donoB, chB, idB };
}

async function tentar(cookies: Record<string, string>, chamadoId: string, anexoId: string) {
  return {
    lista: await get(t.app, `/api/chamados/${chamadoId}/anexos`, cookies),
    link: await post(t.app, `/api/anexos/${anexoId}/link`, {}, cookies),
    envio: await enviarArquivo(
      t.app,
      `/api/chamados/${chamadoId}/anexos`,
      cookies,
      'x.pdf',
      montarPdf(BASE),
    ),
  };
}

describe('other customer (criterion 1)', () => {
  it('lists, links and uploads nothing of another customer, by id', async () => {
    const { a, idA, donoB, chB, idB } = await dois();
    const r = await tentar(donoB.cookies, a.ch.id, idA);
    for (const resp of Object.values(r)) {
      expect(resp.statusCode).toBe(404);
      expect(resp.json()).toEqual(IGUAL_A_INEXISTENTE);
    }
    // And the other way round.
    const volta = await tentar(a.dono.cookies, chB.id, idB);
    for (const resp of Object.values(volta)) expect(resp.statusCode).toBe(404);
  });

  it('answers a denied attachment exactly like one that does not exist', async () => {
    const { idA, donoB } = await dois();
    const existente = await post(t.app, `/api/anexos/${idA}/link`, {}, donoB.cookies);
    const inexistente = await post(t.app, `/api/anexos/${randomUUID()}/link`, {}, donoB.cookies);
    expect(existente.statusCode).toBe(inexistente.statusCode);
    expect(existente.body).toBe(inexistente.body);
    const listaA = await get(t.app, `/api/chamados/${randomUUID()}/anexos`, donoB.cookies);
    expect(listaA.json()).toEqual(IGUAL_A_INEXISTENTE);
  });

  it('audits the attempt on an existing attachment, never on a missing one', async () => {
    const { idA, donoB } = await dois();
    await post(t.app, `/api/anexos/${randomUUID()}/link`, {}, donoB.cookies);
    expect(
      (await owner.db.select().from(auditoria)).filter((x) => x.acao === 'acesso_negado'),
    ).toEqual([]);
    await post(t.app, `/api/anexos/${idA}/link`, {}, donoB.cookies);
    const negados = (await owner.db.select().from(auditoria)).filter(
      (x) => x.acao === 'acesso_negado',
    );
    expect(negados).toHaveLength(1);
    expect(negados[0]).toMatchObject({ usuarioId: donoB.usuario.id, entidadeId: idA });
  });

  it('the response never carries data of another customer (no names, keys or ids)', async () => {
    const { a, idA, donoB } = await dois();
    const todas = Object.values(await tentar(donoB.cookies, a.ch.id, idA))
      .map((r) => r.body)
      .join('');
    expect(todas).not.toContain(idA);
    expect(todas).not.toContain('nota.pdf');
    expect(todas).not.toContain(a.c.id);
  });
});

describe('unit not released and colleagues (criteria 2 and 3)', () => {
  it('a ticket of a unit not released stays hidden, even from the customer manager', async () => {
    const a = await cenarioAnexos(t);
    const [u2] = await owner.db
      .insert(unidades)
      .values({ clienteId: a.c.id, nome: 'Filial sem acesso' })
      .returning();
    const gestor = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.c.id],
      unidades: a.naUnidade,
      gestorCliente: true,
    });
    const outra = await criarChamado(
      { id: a.c.id, unidadeId: u2!.id },
      {
        solicitanteId: a.dono.usuario.id,
      },
    );
    // Seed an approved attachment directly (the uploader could not reach this unit).
    const idOutra = await enviarAprovadoComoEquipe(outra, a.c.id);
    for (const quem of [gestor, a.dono]) {
      const r = await tentar(quem.cookies, outra.id, idOutra);
      for (const resp of Object.values(r)) expect(resp.statusCode).toBe(404);
    }
  });

  it("a colleague sees nothing of another user's ticket; the customer manager does", async () => {
    const a = await cenarioAnexos(t);
    const id = await enviarAprovado(a.ch, a.dono.cookies);
    const colega = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.c.id],
      unidades: a.naUnidade,
    });
    const gestor = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.c.id],
      unidades: a.naUnidade,
      gestorCliente: true,
    });
    for (const resp of Object.values(await tentar(colega.cookies, a.ch.id, id))) {
      expect(resp.statusCode).toBe(404);
    }
    expect((await get(t.app, `/api/chamados/${a.ch.id}/anexos`, gestor.cookies)).statusCode).toBe(
      200,
    );
    const link = await post(t.app, `/api/anexos/${id}/link`, {}, gestor.cookies);
    expect(link.statusCode).toBe(200);
    expect((await get(t.app, link.json().url, gestor.cookies)).statusCode).toBe(200);
  });

  async function enviarAprovadoComoEquipe(ch: { id: string }, clienteId: string): Promise<string> {
    const tec = await usuarioLogado(t.app, { perfis: ['tecnico_amplo'] });
    const r = await enviarArquivo(
      t.app,
      `/api/chamados/${ch.id}/anexos`,
      tec.cookies,
      'filial.pdf',
      montarPdf(BASE),
    );
    expect(r.statusCode).toBe(201);
    await rodarVerificacao();
    expect(clienteId).toBeTruthy();
    return r.json<{ id: string }>().id;
  }
});

describe('technician and portfolio (criterion 1, team side)', () => {
  it('a technician outside the portfolio gets 404; inside the portfolio can download', async () => {
    const { a, idA } = await dois();
    const fora = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [] });
    for (const resp of Object.values(await tentar(fora.cookies, a.ch.id, idA))) {
      expect(resp.statusCode).toBe(404);
    }
    const dentro = a.tec;
    const link = await post(t.app, `/api/anexos/${idA}/link`, {}, dentro.cookies);
    expect(link.statusCode).toBe(200);
    expect((await get(t.app, link.json().url, dentro.cookies)).statusCode).toBe(200);
  });

  it('unauthenticated requests get 401 on every attachment route', async () => {
    const { a, idA } = await dois();
    expect((await get(t.app, `/api/chamados/${a.ch.id}/anexos`)).statusCode).toBe(401);
    expect((await post(t.app, `/api/anexos/${idA}/link`, {})).statusCode).toBe(401);
    expect((await get(t.app, '/api/anexos/baixar/qualquer.coisa')).statusCode).toBe(401);
    expect(
      (
        await enviarArquivo(
          t.app,
          `/api/chamados/${a.ch.id}/anexos`,
          undefined,
          'x.pdf',
          montarPdf(BASE),
        )
      ).statusCode,
    ).toBe(401);
  });
});
