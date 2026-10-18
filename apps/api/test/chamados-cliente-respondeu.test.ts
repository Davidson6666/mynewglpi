// "Cliente respondeu" (David, 2026-10-18, docs/etapa-4.md): a customer's answer to a ticket that
// waits for them must NOT change the status, close the pause or touch the SLA (otherwise the
// customer would control the SLA clock). The team sees a marker instead, until someone from
// the team acts.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { estadoSla } from '../src/chamados/sla.js';
import { chamados, pausas } from '../src/db/schema.js';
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

async function cenario() {
  const c = await criarCliente('Hospital A');
  const cliente = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [c.id],
    unidades: [{ clienteId: c.id, unidadeId: c.unidadeId }],
  });
  const tec = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [c.id] });
  const ch = await criarChamado(c, { solicitanteId: cliente.usuario.id });
  // The technician takes it and asks the customer something (a pause starts).
  await post(t.app, `/api/chamados/${ch.id}/assumir`, {}, tec.cookies);
  await post(t.app, `/api/chamados/${ch.id}/status`, { status: 'aguardando_cliente' }, tec.cookies);
  return { c, cliente, tec, ch };
}
type Cen = Awaited<ReturnType<typeof cenario>>;

const responder = (x: Cen, texto = 'Já reiniciei e continua igual.') =>
  post(t.app, `/api/portal/chamados/${x.ch.id}/comentarios`, { texto }, x.cliente.cookies);

const marcador = async (x: Cen) => {
  const fila = (await get(t.app, '/api/chamados', x.tec.cookies)).json() as {
    id: string;
    clienteRespondeu: boolean;
  }[];
  const daFila = fila.find((c) => c.id === x.ch.id)?.clienteRespondeu;
  const detalhe = (await get(t.app, `/api/chamados/${x.ch.id}`, x.tec.cookies)).json();
  // The two views always agree.
  expect(detalhe.clienteRespondeu).toBe(daFila);
  return daFila;
};

describe('the customer answers a ticket that waits for them', () => {
  it('shows the marker, and changes neither the status, the pause nor the SLA', async () => {
    const x = await cenario();
    expect(await marcador(x)).toBe(false);
    const antes = {
      linha: (await owner.db.select().from(chamados).where(eq(chamados.id, x.ch.id)))[0]!,
      pausas: await owner.db.select().from(pausas).where(eq(pausas.chamadoId, x.ch.id)),
      sla: await estadoSla(owner.db, x.ch.id),
    };
    expect(antes.linha.status).toBe('aguardando_cliente');
    expect(antes.pausas).toHaveLength(1);
    expect(antes.pausas[0]?.fim).toBeNull(); // the pause is open
    expect(antes.linha.prazoResolucao).toBeNull(); // the clock is stopped

    expect((await responder(x)).statusCode).toBe(201);

    expect(await marcador(x)).toBe(true);
    const depois = {
      linha: (await owner.db.select().from(chamados).where(eq(chamados.id, x.ch.id)))[0]!,
      pausas: await owner.db.select().from(pausas).where(eq(pausas.chamadoId, x.ch.id)),
      sla: await estadoSla(owner.db, x.ch.id),
    };
    // The status did not move, the pause is still open, and nothing about the SLA changed.
    expect(depois.linha.status).toBe('aguardando_cliente');
    expect(depois.pausas).toEqual(antes.pausas);
    expect(depois.pausas[0]?.fim).toBeNull();
    expect(depois.linha.prazoResolucao).toBeNull();
    expect(depois.linha.prazoPrimeiroAtendimento).toEqual(antes.linha.prazoPrimeiroAtendimento);
    expect(depois.linha.primeiroAtendimentoEm).toEqual(antes.linha.primeiroAtendimentoEm);
    expect(depois.linha.responsavelId).toBe(antes.linha.responsavelId);
    expect(depois.sla.pausas).toEqual(antes.sla.pausas);
    expect(depois.sla.base).toEqual(antes.sla.base);
    expect(depois.sla.politica).toEqual(antes.sla.politica);
  });

  it('the customer cannot end the pause by answering many times either', async () => {
    const x = await cenario();
    for (let i = 0; i < 5; i++) await responder(x, `Resposta ${i}`);
    const linha = (await owner.db.select().from(chamados).where(eq(chamados.id, x.ch.id)))[0]!;
    expect(linha.status).toBe('aguardando_cliente');
    expect(linha.prazoResolucao).toBeNull();
    expect(await marcador(x)).toBe(true);
  });
});

describe('when the marker goes away: only when the team acts', () => {
  it('a public reply of the team clears it; a new answer of the customer brings it back', async () => {
    const x = await cenario();
    await responder(x);
    expect(await marcador(x)).toBe(true);
    await post(
      t.app,
      `/api/chamados/${x.ch.id}/comentarios`,
      { texto: 'Vou olhar.', interno: false },
      x.tec.cookies,
    );
    expect(await marcador(x)).toBe(false);
    await responder(x, 'Obrigado, aguardo.');
    expect(await marcador(x)).toBe(true);
  });

  it('a status change clears it (and that is when the pause ends, by the team)', async () => {
    const x = await cenario();
    await responder(x);
    expect(await marcador(x)).toBe(true);
    await post(
      t.app,
      `/api/chamados/${x.ch.id}/status`,
      { status: 'em_atendimento' },
      x.tec.cookies,
    );
    expect(await marcador(x)).toBe(false);
    const linha = (await owner.db.select().from(chamados).where(eq(chamados.id, x.ch.id)))[0]!;
    expect(linha.status).toBe('em_atendimento');
    expect(
      (await owner.db.select().from(pausas).where(eq(pausas.chamadoId, x.ch.id)))[0]?.fim,
    ).not.toBeNull();
  });

  it('assigning the ticket to someone clears it', async () => {
    const x = await cenario();
    const outro = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [x.c.id] });
    const gestor = await usuarioLogado(t.app, { perfis: ['gestor'] });
    await responder(x);
    expect(await marcador(x)).toBe(true);
    const r = await post(
      t.app,
      `/api/chamados/${x.ch.id}/atribuir`,
      { responsavelId: outro.usuario.id },
      gestor.cookies,
    );
    expect(r.statusCode).toBeLessThan(300);
    expect(await marcador(x)).toBe(false);
  });

  it('an internal note of the team does NOT clear it (it is not an answer to the customer)', async () => {
    const x = await cenario();
    await responder(x);
    await post(
      t.app,
      `/api/chamados/${x.ch.id}/comentarios`,
      { texto: 'Anotação interna.', interno: true },
      x.tec.cookies,
    );
    expect(await marcador(x)).toBe(true);
  });

  it('is not shown when the customer has not answered, and never reaches the customer API', async () => {
    const x = await cenario();
    await post(
      t.app,
      `/api/chamados/${x.ch.id}/comentarios`,
      { texto: 'Pode me dizer o modelo?', interno: false },
      x.tec.cookies,
    );
    expect(await marcador(x)).toBe(false);
    await responder(x);
    const doPortal = await get(t.app, `/api/portal/chamados/${x.ch.id}`, x.cliente.cookies);
    expect(doPortal.body).not.toMatch(/clienteRespondeu|respondeu/i);
    const lista = await get(t.app, '/api/portal/chamados', x.cliente.cookies);
    expect(lista.body).not.toMatch(/clienteRespondeu|respondeu/i);
  });

  it('works for every open status, so the team also sees it on a resolved ticket', async () => {
    const x = await cenario();
    await post(
      t.app,
      `/api/chamados/${x.ch.id}/status`,
      { status: 'em_atendimento' },
      x.tec.cookies,
    );
    await post(t.app, `/api/chamados/${x.ch.id}/resolver`, { resumo: 'Reiniciado' }, x.tec.cookies);
    await responder(x, 'Na verdade ainda falha.');
    // A resolved ticket is not in the default queue: look at the detail and at the full queue.
    const detalhe = (await get(t.app, `/api/chamados/${x.ch.id}`, x.tec.cookies)).json();
    expect(detalhe.clienteRespondeu).toBe(true);
    const fila = (await get(t.app, '/api/chamados?encerrados=1', x.tec.cookies)).json() as {
      id: string;
      clienteRespondeu: boolean;
    }[];
    expect(fila.find((c) => c.id === x.ch.id)?.clienteRespondeu).toBe(true);
  });
});
