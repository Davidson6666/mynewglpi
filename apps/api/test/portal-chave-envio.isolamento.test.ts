// MANDATORY isolation test, step 12: a send key can never be used to read, take or block a ticket
// of someone else. The same key from another user or another customer is just another attempt.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { chamados } from '../src/db/schema.js';
import { criarAppTeste, post, usuarioLogado, type AppTeste } from './helpers/app.js';
import { criarCliente, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});
beforeEach(limparBanco);

const corpo = (extra: object) => ({
  urgencia: 'media',
  titulo: 'Sem internet',
  descricao: 'Estamos sem internet no andar inteiro.',
  ...extra,
});

describe('the send key across customers', () => {
  it('the same key from another customer creates that customer’s own ticket, and never returns the first', async () => {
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
    const chaveEnvio = randomUUID();
    const deA = await post(
      t.app,
      '/api/portal/chamados',
      corpo({ chaveEnvio, titulo: 'SEGREDO-DO-HOSPITAL-A' }),
      donoA.cookies,
    );
    // B guesses or reuses A's key (it is only a random number, not a credential).
    const deB = await post(t.app, '/api/portal/chamados', corpo({ chaveEnvio }), donoB.cookies);
    expect(deB.statusCode).toBe(201);
    expect(deB.json().id).not.toBe(deA.json().id);
    expect(deB.body).not.toContain('SEGREDO-DO-HOSPITAL-A');
    const linhas = await owner.db.select().from(chamados);
    expect(linhas).toHaveLength(2);
    expect(linhas.find((l) => l.id === deB.json().id)?.clienteId).toBe(b.id);
    // A different content under A's key is a 409 only for A's own user; B never sees A's content.
    const conflito = await post(
      t.app,
      '/api/portal/chamados',
      corpo({ chaveEnvio, titulo: 'Outro título de B' }),
      donoB.cookies,
    );
    expect(conflito.statusCode).toBe(409);
    expect(conflito.body).not.toContain('SEGREDO-DO-HOSPITAL-A');
  });

  it('a user without permission to open tickets cannot use a key to read anything', async () => {
    const a = await criarCliente('Hospital A');
    const dono = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    const semPermissao = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
      individuais: [{ permissao: 'abrir_chamados', concedida: false }],
    });
    const chaveEnvio = randomUUID();
    await post(t.app, '/api/portal/chamados', corpo({ chaveEnvio }), dono.cookies);
    const r = await post(
      t.app,
      '/api/portal/chamados',
      corpo({ chaveEnvio }),
      semPermissao.cookies,
    );
    expect(r.statusCode).toBe(403);
    expect(await owner.db.select().from(chamados)).toHaveLength(1);
  });
});
