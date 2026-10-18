// MANDATORY isolation tests, step 10 (docs/etapa-4.md): a machine of a unit that was not released
// answers exactly like a machine that does not exist; another customer never appears in
// "Minhas máquinas" or "Minha empresa"; the database (RLS) agrees with the API.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditoria, maquinas, unidades, usuarios } from '../src/db/schema.js';
import { criarAppTeste, get, post, usuarioLogado, type AppTeste } from './helpers/app.js';
import {
  comoApp,
  criarChamado,
  criarCliente,
  criarMaquina,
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

const INEXISTENTE = '88888888-8888-4888-8888-888888888888';

async function cenario() {
  const a = await criarCliente('Hospital A');
  const b = await criarCliente('Advocacia B');
  const [filial] = await owner.db
    .insert(unidades)
    .values({ clienteId: a.id, nome: 'Filial Secreta' })
    .returning();
  const mMatriz = await criarMaquina(a, { nome: 'MATRIZ-01' });
  const mFilial = await criarMaquina(
    { id: a.id, unidadeId: filial!.id },
    { nome: 'FILIAL-01', anydeskId: '123123123', ipInterno: '10.9.9.9' },
  );
  const mB = await criarMaquina(b, { nome: 'ADV-01', anydeskId: '999888777' });
  const naMatriz = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
  });
  const gestorMatriz = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    gestorCliente: true,
  });
  const donoB = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [b.id],
    unidades: [{ clienteId: b.id, unidadeId: b.unidadeId }],
  });
  return { a, b, filial: filial!, mMatriz, mFilial, mB, naMatriz, gestorMatriz, donoB };
}

describe('machine of a unit that was not released, or of another customer', () => {
  it('answers exactly like a machine that does not exist, in the list and in the page', async () => {
    const x = await cenario();
    const inexistente = await get(t.app, `/api/portal/maquinas/${INEXISTENTE}`, x.naMatriz.cookies);
    expect(inexistente.statusCode).toBe(404);
    for (const quem of [x.naMatriz, x.gestorMatriz]) {
      // Even the customer manager only sees the units released to them.
      const r = await get(t.app, `/api/portal/maquinas/${x.mFilial.id}`, quem.cookies);
      expect(r.statusCode).toBe(404);
      expect(r.body).toBe(inexistente.body);
    }
    const deB = await get(t.app, `/api/portal/maquinas/${x.mB.id}`, x.naMatriz.cookies);
    expect(deB.statusCode).toBe(404);
    expect(deB.body).toBe(inexistente.body);
    const doMeuLado = await get(t.app, `/api/portal/maquinas/${x.mMatriz.id}`, x.donoB.cookies);
    expect(doMeuLado.statusCode).toBe(404);
    expect(doMeuLado.body).toBe(inexistente.body);

    const lista = (await get(t.app, '/api/portal/maquinas', x.naMatriz.cookies)).json();
    expect(lista.map((m: { nome: string }) => m.nome)).toEqual(['MATRIZ-01']);
    const listaB = (await get(t.app, '/api/portal/maquinas', x.donoB.cookies)).json();
    expect(listaB.map((m: { nome: string }) => m.nome)).toEqual(['ADV-01']);
  });

  it('a denied access to an existing machine is audited; an unknown id is not', async () => {
    const x = await cenario();
    await get(t.app, `/api/portal/maquinas/${x.mFilial.id}`, x.naMatriz.cookies);
    await get(t.app, `/api/portal/maquinas/${INEXISTENTE}`, x.naMatriz.cookies);
    const negados = (await owner.db.select().from(auditoria)).filter(
      (a) => a.acao === 'acesso_negado' && a.entidade === 'maquinas',
    );
    expect(negados.map((n) => n.entidadeId)).toEqual([x.mFilial.id]);
    expect(negados[0]?.usuarioId).toBe(x.naMatriz.usuario.id);
  });

  it('no response carries the name, the AnyDesk ID or the IP of a machine that is not theirs', async () => {
    const x = await cenario();
    const respostas = [
      await get(t.app, '/api/portal/maquinas', x.naMatriz.cookies),
      await get(t.app, '/api/portal/empresa', x.naMatriz.cookies),
      await get(t.app, `/api/portal/maquinas/${x.mFilial.id}`, x.naMatriz.cookies),
      await get(t.app, `/api/portal/maquinas/${x.mB.id}`, x.naMatriz.cookies),
    ];
    for (const r of respostas) {
      for (const proibido of [
        'FILIAL-01',
        'ADV-01',
        '123123123',
        '999888777',
        '10.9.9.9',
        'Filial Secreta',
        'Advocacia B',
      ]) {
        expect(r.body, proibido).not.toContain(proibido);
      }
    }
  });

  it('tickets of the machine page are limited by the ticket rules, not only by the machine', async () => {
    const x = await cenario();
    // A ticket of ANOTHER customer user that was (wrongly) linked to a machine of this customer.
    const alheio = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [x.a.id],
      unidades: [{ clienteId: x.a.id, unidadeId: x.a.unidadeId }],
    });
    await criarChamado(x.a, {
      solicitanteId: alheio.usuario.id,
      maquinaId: x.mMatriz.id,
      titulo: 'Chamado de outro usuário',
    });
    const r = await get(t.app, `/api/portal/maquinas/${x.mMatriz.id}`, x.naMatriz.cookies);
    expect(r.statusCode).toBe(200);
    expect(r.json().chamados).toEqual([]);
    expect(r.body).not.toContain('Chamado de outro usuário');
  });

  it('row level security agrees with the API: the database itself hides the machines', async () => {
    const x = await cenario();
    const ve = async (usuarioId: string) =>
      (await comoApp(usuarioId, (tx) => tx.select({ id: maquinas.id }).from(maquinas))).map(
        (m) => m.id,
      );
    expect(await ve(x.naMatriz.usuario.id)).toEqual([x.mMatriz.id]);
    expect(await ve(x.gestorMatriz.usuario.id)).toEqual([x.mMatriz.id]);
    expect(await ve(x.donoB.usuario.id)).toEqual([x.mB.id]);
    // Releasing the unit makes the machine appear, taking it back makes it disappear.
    const { usuarioClienteUnidades } = await import('../src/db/schema.js');
    await owner.db
      .insert(usuarioClienteUnidades)
      .values({ usuarioId: x.naMatriz.usuario.id, clienteId: x.a.id, unidadeId: x.filial.id });
    expect((await ve(x.naMatriz.usuario.id)).sort()).toEqual([x.mMatriz.id, x.mFilial.id].sort());
    expect(
      (await get(t.app, `/api/portal/maquinas/${x.mFilial.id}`, x.naMatriz.cookies)).statusCode,
    ).toBe(200);
  });

  it('team users get 403 on the portal machine and company routes (no portal data for the team)', async () => {
    const x = await cenario();
    const tec = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [x.a.id] });
    for (const url of [
      '/api/portal/maquinas',
      `/api/portal/maquinas/${x.mMatriz.id}`,
      '/api/portal/empresa',
    ]) {
      expect((await get(t.app, url, tec.cookies)).statusCode, url).toBe(403);
      const anon = await t.app.inject({ method: 'GET', url });
      expect(anon.statusCode, `anonymous ${url}`).toBe(401);
    }
  });
});

describe('company and contacts', () => {
  it('another customer and unreleased units never appear, not even by name', async () => {
    const x = await cenario();
    const r = await get(t.app, '/api/portal/empresa', x.gestorMatriz.cookies);
    expect(r.statusCode).toBe(200);
    const { empresas } = r.json();
    expect(empresas).toHaveLength(1);
    expect(empresas[0].unidades).toHaveLength(1);
    expect(r.body).not.toContain('Filial Secreta');
    expect(r.body).not.toContain('Advocacia B');
    const deB = (await get(t.app, '/api/portal/empresa', x.donoB.cookies)).json();
    expect(deB.empresas).toHaveLength(1);
    expect(deB.empresas[0].nome).toBe('Advocacia B');
    expect(JSON.stringify(deB)).not.toContain('Hospital A');
  });

  it('a person released only to an unreleased unit is invisible to the others, e-mail included', async () => {
    const x = await cenario();
    const soFilial = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [x.a.id],
      unidades: [{ clienteId: x.a.id, unidadeId: x.filial.id }],
    });
    await owner.db
      .update(usuarios)
      .set({ nome: 'Pessoa Da Filial' })
      .where(eq(usuarios.id, soFilial.usuario.id));
    const r = await get(t.app, '/api/portal/empresa', x.gestorMatriz.cookies);
    expect(r.body).not.toContain('Pessoa Da Filial');
    expect(r.body).not.toContain(soFilial.usuario.email);
  });
});

describe('WhatsApp consent never crosses users', () => {
  it('no field of the request chooses whose consent changes: the session decides', async () => {
    const x = await cenario();
    const r = await post(
      t.app,
      '/api/portal/whatsapp/aceitar',
      { usuarioId: x.donoB.usuario.id, id: x.donoB.usuario.id },
      x.naMatriz.cookies,
    );
    expect(r.statusCode).toBeLessThan(500);
    const linhas = await owner.db.select().from(usuarios);
    const comAceite = linhas.filter((u) => u.consentimentoWhatsappEm).map((u) => u.id);
    expect(comAceite).toEqual([x.naMatriz.usuario.id]);
    const audit = (await owner.db.select().from(auditoria)).filter(
      (a) => a.acao === 'consentimento_whatsapp_dado',
    );
    expect(audit.map((a) => a.usuarioId)).toEqual([x.naMatriz.usuario.id]);
  });
});
