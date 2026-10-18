// Step 8, found and fixed in step 14 (docs/etapa-4.md): the "other phone or extension" a customer
// types on the portal form was saved, but the team's ticket detail never returned it, so the line
// "Contato para retorno" on the team screen could not appear. The browser test
// (e2e/contato-retorno.spec.ts) found it; this one keeps the API side from regressing.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { criarAppTeste, get, post, usuarioLogado, type AppTeste } from './helpers/app.js';
import { criarCliente, encerrarConexoes, limparBanco } from './helpers/db.js';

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
  const cliente = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
  });
  const gestor = await usuarioLogado(t.app, { perfis: ['gestor'] });
  return { a, cliente, gestor };
}

const abrir = (x: Awaited<ReturnType<typeof cenario>>, extra: object = {}) =>
  post(
    t.app,
    '/api/portal/chamados',
    {
      urgencia: 'media',
      titulo: 'Sem internet',
      descricao: 'Estamos sem internet no andar.',
      ...extra,
    },
    x.cliente.cookies,
  );

describe('the contact for return reaches the team', () => {
  it("the team's ticket detail returns what the customer typed", async () => {
    const x = await cenario();
    const r = await abrir(x, { contatoRetorno: '(11) 95555-4444' });
    expect(r.statusCode).toBe(201);
    const detalhe = await get(t.app, `/api/chamados/${r.json().id}`, x.gestor.cookies);
    expect(detalhe.statusCode).toBe(200);
    expect(detalhe.json().contatoRetorno).toBe('(11) 95555-4444');
  });

  it('is null when the customer typed none', async () => {
    const x = await cenario();
    const r = await abrir(x);
    const detalhe = await get(t.app, `/api/chamados/${r.json().id}`, x.gestor.cookies);
    expect(detalhe.json().contatoRetorno).toBeNull();
  });
});
