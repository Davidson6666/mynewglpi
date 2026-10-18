// David, 2026-10-18: the customer manager does not hear about colleagues' tickets by default, but
// can turn on "avisos dos chamados da minha equipe" (off at first). Turned on, the manager is told
// only about tickets of the units they manage, never of another customer or an unreleased unit.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { notificacoes, unidades, usuarioClienteUnidades } from '../src/db/schema.js';
import { ORIGEM, criarAppTeste, get, post, usuarioLogado, type AppTeste } from './helpers/app.js';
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
  const a = await criarCliente('Hospital A');
  const b = await criarCliente('Advocacia B');
  const [filial] = await owner.db
    .insert(unidades)
    .values({ clienteId: a.id, nome: 'Filial' })
    .returning();
  const matriz = [{ clienteId: a.id, unidadeId: a.unidadeId }];
  const gestor = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: matriz, // manages only the main unit
    gestorCliente: true,
  });
  const colega = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: matriz,
  });
  const colegaFilial = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: [{ clienteId: a.id, unidadeId: filial!.id }],
  });
  const donoB = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [b.id],
    unidades: [{ clienteId: b.id, unidadeId: b.unidadeId }],
  });
  const tec = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id, b.id] });
  const chColega = await criarChamado(a, { solicitanteId: colega.usuario.id });
  const chFilial = await criarChamado(
    { id: a.id, unidadeId: filial!.id },
    { solicitanteId: colegaFilial.usuario.id },
  );
  const chB = await criarChamado(b, { solicitanteId: donoB.usuario.id });
  return {
    a,
    b,
    filial: filial!,
    gestor,
    colega,
    colegaFilial,
    donoB,
    tec,
    chColega,
    chFilial,
    chB,
  };
}
type Cen = Awaited<ReturnType<typeof cenario>>;

const prefs = (quem: { cookies: Record<string, string> }) =>
  get(t.app, '/api/portal/preferencias-aviso', quem.cookies);
const salvar = (quem: { cookies: Record<string, string> }, corpo: object) =>
  t.app.inject({
    method: 'PUT',
    url: '/api/portal/preferencias-aviso',
    payload: corpo,
    cookies: quem.cookies,
    headers: { origin: ORIGEM },
  });
const ligar = (quem: { cookies: Record<string, string> }, extra: object = {}) =>
  salvar(quem, { emailStatus: true, emailResposta: true, avisosEquipe: true, ...extra });
const assumir = (x: Cen, id: string) =>
  post(t.app, `/api/chamados/${id}/assumir`, {}, x.tec.cookies);
const avisosDe = async (usuarioId: string, canal?: 'painel' | 'email') =>
  (await owner.db.select().from(notificacoes)).filter(
    (n) => n.destinatarioId === usuarioId && (!canal || n.canal === canal),
  );

describe('the switch "avisos dos chamados da minha equipe"', () => {
  it('is off by default, for the manager and for everyone', async () => {
    const x = await cenario();
    for (const quem of [x.gestor, x.colega]) {
      expect((await prefs(quem)).json()).toMatchObject({ avisosEquipe: false });
    }
    // Off: the manager hears nothing about a colleague's ticket (bell or e-mail).
    await assumir(x, x.chColega.id);
    expect(await avisosDe(x.gestor.usuario.id)).toEqual([]);
    expect((await get(t.app, '/api/portal/avisos', x.gestor.cookies)).json().avisos).toEqual([]);
  });

  it('turned on: the manager hears about colleagues of the units they manage (bell and e-mail)', async () => {
    const x = await cenario();
    expect((await ligar(x.gestor)).statusCode).toBe(200);
    expect((await prefs(x.gestor)).json()).toMatchObject({ avisosEquipe: true });
    await assumir(x, x.chColega.id);
    expect((await avisosDe(x.gestor.usuario.id, 'painel')).map((n) => n.referenciaId)).toEqual([
      x.chColega.id,
    ]);
    expect((await avisosDe(x.gestor.usuario.id, 'email')).map((n) => n.referenciaId)).toEqual([
      x.chColega.id,
    ]);
    // The colleague (the requester) still hears it too, exactly once.
    expect(await avisosDe(x.colega.usuario.id, 'painel')).toHaveLength(1);
    const sino = (await get(t.app, '/api/portal/avisos', x.gestor.cookies)).json();
    expect(sino.avisos.map((a: { chamadoId: string }) => a.chamadoId)).toEqual([x.chColega.id]);
  });

  it('turned on: only the units the manager manages; never another unit, never another customer', async () => {
    const x = await cenario();
    await ligar(x.gestor);
    await assumir(x, x.chFilial.id); // a unit the manager is not released to
    await assumir(x, x.chB.id); // another customer
    expect(await avisosDe(x.gestor.usuario.id)).toEqual([]);
    // Released to the second unit, the manager starts to hear about it.
    await owner.db
      .insert(usuarioClienteUnidades)
      .values({ usuarioId: x.gestor.usuario.id, clienteId: x.a.id, unidadeId: x.filial.id });
    await post(
      t.app,
      `/api/chamados/${x.chFilial.id}/comentarios`,
      { texto: 'Olá', interno: false },
      x.tec.cookies,
    );
    expect((await avisosDe(x.gestor.usuario.id, 'painel')).map((n) => n.referenciaId)).toEqual([
      x.chFilial.id,
    ]);
  });

  it('the manager who is also the requester gets one notice, not two', async () => {
    const x = await cenario();
    await ligar(x.gestor);
    const meu = await criarChamado(x.a, { solicitanteId: x.gestor.usuario.id });
    await assumir(x, meu.id);
    expect(await avisosDe(x.gestor.usuario.id, 'painel')).toHaveLength(1);
    expect(await avisosDe(x.gestor.usuario.id, 'email')).toHaveLength(1);
  });

  it('the two e-mail switches still apply to what the manager receives about the team', async () => {
    const x = await cenario();
    await ligar(x.gestor, { emailStatus: false });
    await assumir(x, x.chColega.id);
    expect(await avisosDe(x.gestor.usuario.id, 'painel')).toHaveLength(1);
    expect(await avisosDe(x.gestor.usuario.id, 'email')).toEqual([]);
  });

  it('a common user who turns it on hears nothing about colleagues (it only exists for managers)', async () => {
    const x = await cenario();
    const outro = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [x.a.id],
      unidades: [{ clienteId: x.a.id, unidadeId: x.a.unidadeId }],
    });
    await ligar(outro);
    await assumir(x, x.chColega.id);
    expect(await avisosDe(outro.usuario.id)).toEqual([]);
  });

  it('a manager of ANOTHER customer who turns it on hears nothing about this customer', async () => {
    const x = await cenario();
    const gestorB = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [x.b.id],
      unidades: [{ clienteId: x.b.id, unidadeId: x.b.unidadeId }],
      gestorCliente: true,
    });
    await ligar(gestorB);
    await assumir(x, x.chColega.id);
    expect(await avisosDe(gestorB.usuario.id)).toEqual([]);
  });

  it('turning it off stops it at once', async () => {
    const x = await cenario();
    await ligar(x.gestor);
    await salvar(x.gestor, { emailStatus: true, emailResposta: true, avisosEquipe: false });
    await assumir(x, x.chColega.id);
    expect(await avisosDe(x.gestor.usuario.id)).toEqual([]);
  });
});
