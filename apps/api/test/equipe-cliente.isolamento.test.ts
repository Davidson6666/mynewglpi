// MANDATORY tests for step 6 (docs/etapa-4.md): the customer manager creates and removes
// accounts, so every privilege-escalation path is tested here, through the real API.
//  - invite with a store profile (technician, manager, admin, wide technician)
//  - invite for a unit the manager does not have
//  - deactivate a manager, oneself, someone from the store, someone from another customer
//  - invite an e-mail that already exists elsewhere, without revealing that it exists
import { PERFIS } from '@glpi/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditoria,
  convites,
  perfis,
  sessoesLogin,
  unidades,
  usuarioCliente,
  usuarioClienteUnidades,
  usuarios,
} from '../src/db/schema.js';
import { criarAppTeste, get, post, usuarioLogado, type AppTeste } from './helpers/app.js';
import {
  comoApp,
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
beforeEach(async () => {
  await limparBanco();
  t.mailer.enviadas.length = 0;
});

const NAO_ENCONTRADO = { mensagem: 'Não encontramos o que você procurou.' };
const TIPOS_DE_EQUIPE = PERFIS.filter((p) => p !== 'cliente');

async function cenario() {
  const a = await criarCliente('Hospital A');
  const [u2] = await owner.db
    .insert(unidades)
    .values({ clienteId: a.id, nome: 'Filial sem acesso do gestor' })
    .returning();
  const b = await criarCliente('Advocacia B');
  const na1 = [{ clienteId: a.id, unidadeId: a.unidadeId }];
  const gestor = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: na1,
    gestorCliente: true,
  });
  const colega = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: na1,
  });
  const gestorB = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [b.id],
    unidades: [{ clienteId: b.id, unidadeId: b.unidadeId }],
    gestorCliente: true,
  });
  const deB = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [b.id],
    unidades: [{ clienteId: b.id, unidadeId: b.unidadeId }],
  });
  const tecnico = await usuarioLogado(t.app, { perfis: ['tecnico_amplo'] });
  return { a, b, outraUnidadeA: u2!.id, gestor, colega, gestorB, deB, tecnico };
}

const convidar = (cookies: Record<string, string>, corpo: Record<string, unknown>) =>
  post(t.app, '/api/equipe-cliente/convites', corpo, cookies);
const desativar = (cookies: Record<string, string>, id: string) =>
  post(t.app, `/api/equipe-cliente/usuarios/${id}/desativar`, {}, cookies);
const totalConvites = async () => (await owner.db.select().from(convites)).length;

describe('invite with a store profile (privilege escalation)', () => {
  for (const perfil of TIPOS_DE_EQUIPE) {
    it(`refuses perfil "${perfil}" in the body and creates nothing`, async () => {
      const c = await cenario();
      const r = await convidar(c.gestor.cookies, {
        email: 'novo@teste.local',
        clienteId: c.a.id,
        unidadeIds: [c.a.unidadeId],
        perfil,
      });
      expect(r.statusCode).toBe(400);
      expect(await totalConvites()).toBe(0);
      expect(t.mailer.enviadas).toEqual([]);
    });

    it(`the database also refuses an invitation with profile "${perfil}" from a customer manager`, async () => {
      const c = await cenario();
      const [p] = await owner.db.select().from(perfis).where(eq(perfis.codigo, perfil));
      const msg = await erroDoBanco(
        comoApp(c.gestor.usuario.id, (tx) =>
          tx.insert(convites).values({
            email: 'novo@teste.local',
            clienteId: c.a.id,
            perfilId: p!.id,
            criadoPorId: c.gestor.usuario.id,
            tokenHash: `h-${perfil}`,
            expiraEm: new Date(Date.now() + 3_600_000),
            unidadeIds: [c.a.unidadeId],
          }),
        ),
      );
      expect(msg).toContain('row-level security');
      expect(await totalConvites()).toBe(0);
    });
  }

  it('even the explicit "cliente" profile is not a body field (the server decides)', async () => {
    const c = await cenario();
    const r = await convidar(c.gestor.cookies, {
      email: 'novo@teste.local',
      clienteId: c.a.id,
      unidadeIds: [c.a.unidadeId],
      perfil: 'cliente',
    });
    expect(r.statusCode).toBe(400);
  });

  it('an invited colleague ends up with the customer profile only, no manager, no store permission', async () => {
    const c = await cenario();
    const r = await convidar(c.gestor.cookies, {
      email: 'Novo.Colega@Teste.local',
      clienteId: c.a.id,
      unidadeIds: [c.a.unidadeId],
    });
    expect(r.statusCode).toBe(202);
    const [mensagem] = t.mailer.para('novo.colega@teste.local');
    const token = /#token=([\w-]+)/.exec(mensagem?.texto ?? '')?.[1];
    expect(token).toBeTruthy();
    const aceite = await post(t.app, '/api/convites/aceitar', {
      token,
      nome: 'Novo Colega',
      senha: 'uma-senha-bem-forte-123',
    });
    expect(aceite.statusCode).toBe(201);
    const [novo] = await owner.db
      .select()
      .from(usuarios)
      .where(eq(usuarios.email, 'novo.colega@teste.local'));
    expect(novo?.tipo).toBe('cliente');
    const vinc = await owner.db
      .select()
      .from(usuarioCliente)
      .where(eq(usuarioCliente.usuarioId, novo!.id));
    expect(vinc).toEqual([{ usuarioId: novo!.id, clienteId: c.a.id, eGestorDoCliente: false }]);
    const login = await post(t.app, '/api/auth/login', {
      email: 'novo.colega@teste.local',
      senha: 'uma-senha-bem-forte-123',
    });
    const sessao = (
      await get(t.app, '/api/auth/sessao', {
        glpi_sessao: login.cookies.find((x) => x.name === 'glpi_sessao')!.value,
      })
    ).json();
    expect(sessao.perfis).toEqual(['cliente']);
    expect(sessao.permissoes).not.toContain('gerenciar_equipe_cliente');
    expect(sessao.permissoes).not.toContain('atender_chamados');
    expect(sessao.permissoes).not.toContain('gerenciar_usuarios');
  });
});

describe('invite for a unit the manager does not have', () => {
  it('refuses a unit of the same customer that was not released, of another customer, or unknown', async () => {
    const c = await cenario();
    const casos = [
      [c.outraUnidadeA],
      [c.b.unidadeId],
      ['11111111-1111-4111-8111-111111111111'],
      [c.a.unidadeId, c.outraUnidadeA],
    ];
    const respostas = [];
    for (const unidadeIds of casos) {
      const r = await convidar(c.gestor.cookies, {
        email: 'x@teste.local',
        clienteId: c.a.id,
        unidadeIds,
      });
      expect(r.statusCode).toBe(400);
      respostas.push(r.json().mensagem);
    }
    // The same message for all: nothing tells which units exist elsewhere.
    expect(new Set(respostas).size).toBe(1);
    expect(await totalConvites()).toBe(0);
    expect(t.mailer.enviadas).toEqual([]);
  });

  it('refuses a customer the person does not manage, answering like an unknown customer', async () => {
    const c = await cenario();
    const alheio = await convidar(c.gestor.cookies, {
      email: 'x@teste.local',
      clienteId: c.b.id,
      unidadeIds: [c.b.unidadeId],
    });
    const inexistente = await convidar(c.gestor.cookies, {
      email: 'x@teste.local',
      clienteId: '22222222-2222-4222-8222-222222222222',
      unidadeIds: [c.b.unidadeId],
    });
    expect(alheio.statusCode).toBe(404);
    expect(alheio.json()).toEqual(NAO_ENCONTRADO);
    expect(inexistente.statusCode).toBe(alheio.statusCode);
    expect(inexistente.body).toBe(alheio.body);
    expect(await totalConvites()).toBe(0);
  });

  it('a common user (not a manager) and the store team cannot use the route', async () => {
    const c = await cenario();
    const corpo = { email: 'x@teste.local', clienteId: c.a.id, unidadeIds: [c.a.unidadeId] };
    for (const quem of [c.colega, c.tecnico]) {
      expect((await convidar(quem.cookies, corpo)).statusCode).toBe(403);
    }
    const admin = await usuarioLogado(t.app, { perfis: ['admin'] });
    expect((await convidar(admin.cookies, corpo)).statusCode).toBe(403);
    expect((await convidar({}, corpo)).statusCode).toBe(401);
    expect(await totalConvites()).toBe(0);
  });

  it('refuses more than 20 invitations in one hour', async () => {
    const c = await cenario();
    for (let i = 0; i < 20; i++) {
      const r = await convidar(c.gestor.cookies, {
        email: `pessoa${i}@teste.local`,
        clienteId: c.a.id,
        unidadeIds: [c.a.unidadeId],
      });
      expect(r.statusCode).toBe(202);
    }
    const r = await convidar(c.gestor.cookies, {
      email: 'pessoa21@teste.local',
      clienteId: c.a.id,
      unidadeIds: [c.a.unidadeId],
    });
    expect(r.statusCode).toBe(429);
    expect(await totalConvites()).toBe(20);
  });
});

describe('daily invitation ceiling', () => {
  it('refuses the 51st invitation in 24 hours even when the hourly limit is free', async () => {
    const c = await cenario();
    const { perfis } = await import('../src/db/schema.js');
    const [perfilCliente] = await owner.db
      .select()
      .from(perfis)
      .where(eq(perfis.codigo, 'cliente'));
    // 50 invitations sent between 2 and 20 hours ago: the hourly window is empty.
    await owner.db.insert(convites).values(
      Array.from({ length: 50 }, (_, i) => ({
        email: `antigo${i}@teste.local`,
        clienteId: c.a.id,
        perfilId: perfilCliente!.id,
        criadoPorId: c.gestor.usuario.id,
        tokenHash: `antigo-${i}`,
        criadoEm: new Date(Date.now() - (2 + (i % 18)) * 3_600_000),
        expiraEm: new Date(Date.now() + 3_600_000),
        unidadeIds: [c.a.unidadeId],
      })),
    );
    const r = await convidar(c.gestor.cookies, {
      email: 'mais-um@teste.local',
      clienteId: c.a.id,
      unidadeIds: [c.a.unidadeId],
    });
    expect(r.statusCode).toBe(429);
    expect(r.json().mensagem).toContain('hoje');
    expect(await totalConvites()).toBe(50);
    // Invitations older than 24 hours do not count.
    await owner.db
      .update(convites)
      .set({ criadoEm: new Date(Date.now() - 25 * 3_600_000) })
      .where(eq(convites.criadoPorId, c.gestor.usuario.id));
    expect(
      (
        await convidar(c.gestor.cookies, {
          email: 'mais-um@teste.local',
          clienteId: c.a.id,
          unidadeIds: [c.a.unidadeId],
        })
      ).statusCode,
    ).toBe(202);
  });

  it('the ceiling is per manager, not shared', async () => {
    const c = await cenario();
    const r = await convidar(c.gestorB.cookies, {
      email: 'b@teste.local',
      clienteId: c.b.id,
      unidadeIds: [c.b.unidadeId],
    });
    expect(r.statusCode).toBe(202);
  });
});

describe('deactivate (criterion 14 and its limits)', () => {
  async function estaAtivo(id: string) {
    const [u] = await owner.db.select().from(usuarios).where(eq(usuarios.id, id));
    return u?.ativo;
  }

  it("deactivates a colleague and the colleague's valid session stops working at once", async () => {
    const c = await cenario();
    expect((await get(t.app, '/api/auth/sessao', c.colega.cookies)).statusCode).toBe(200);
    const r = await desativar(c.gestor.cookies, c.colega.usuario.id);
    expect(r.statusCode).toBe(204);
    expect(await estaAtivo(c.colega.usuario.id)).toBe(false);
    // Same cookie, still unexpired, but the session is gone.
    expect((await get(t.app, '/api/auth/sessao', c.colega.cookies)).statusCode).toBe(401);
    const abertas = (await owner.db.select().from(sessoesLogin)).filter(
      (s) => s.usuarioId === c.colega.usuario.id && s.revogadaEm === null,
    );
    expect(abertas).toEqual([]);
    const [reg] = (await owner.db.select().from(auditoria)).filter(
      (x) => x.acao === 'usuario_desativado',
    );
    expect(reg).toMatchObject({
      usuarioId: c.gestor.usuario.id,
      entidadeId: c.colega.usuario.id,
      clienteId: c.a.id,
    });
  });

  it('refuses another manager of the same customer', async () => {
    const c = await cenario();
    const outroGestor = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [c.a.id],
      unidades: [{ clienteId: c.a.id, unidadeId: c.a.unidadeId }],
      gestorCliente: true,
    });
    const r = await desativar(c.gestor.cookies, outroGestor.usuario.id);
    expect(r.statusCode).toBe(404);
    expect(await estaAtivo(outroGestor.usuario.id)).toBe(true);
  });

  it('refuses oneself', async () => {
    const c = await cenario();
    const r = await desativar(c.gestor.cookies, c.gestor.usuario.id);
    expect(r.statusCode).toBe(400);
    expect(await estaAtivo(c.gestor.usuario.id)).toBe(true);
    // And the database function agrees, even if the API check were skipped.
    const direto = await comoApp(c.gestor.usuario.id, (tx) =>
      tx.execute<{ ok: boolean }>(
        sql`select gestor_desativar_usuario(${c.gestor.usuario.id}::uuid, null) as ok`,
      ),
    );
    expect(direto.rows[0]?.ok).toBe(false);
    expect(await estaAtivo(c.gestor.usuario.id)).toBe(true);
  });

  it('refuses someone from the store and someone from another customer, with the same 404', async () => {
    const c = await cenario();
    const lojista = await desativar(c.gestor.cookies, c.tecnico.usuario.id);
    const outroCliente = await desativar(c.gestor.cookies, c.deB.usuario.id);
    const gestorDeB = await desativar(c.gestor.cookies, c.gestorB.usuario.id);
    const desconhecido = await desativar(c.gestor.cookies, '33333333-3333-4333-8333-333333333333');
    for (const r of [lojista, outroCliente, gestorDeB, desconhecido]) {
      expect(r.statusCode).toBe(404);
      expect(r.json()).toEqual(NAO_ENCONTRADO);
    }
    for (const u of [c.tecnico, c.deB, c.gestorB]) expect(await estaAtivo(u.usuario.id)).toBe(true);
    // Attempts on accounts that exist are audited; the unknown id is not.
    const negados = (await owner.db.select().from(auditoria)).filter(
      (x) => x.acao === 'acesso_negado',
    );
    expect(negados.map((n) => n.entidadeId).sort()).toEqual(
      [c.tecnico.usuario.id, c.deB.usuario.id, c.gestorB.usuario.id].sort(),
    );
  });

  it('refuses an account shared with another customer (deactivation is global)', async () => {
    const c = await cenario();
    await owner.db
      .insert(usuarioCliente)
      .values({ usuarioId: c.colega.usuario.id, clienteId: c.b.id });
    const r = await desativar(c.gestor.cookies, c.colega.usuario.id);
    expect(r.statusCode).toBe(404);
    expect(await estaAtivo(c.colega.usuario.id)).toBe(true);
    expect((await get(t.app, '/api/auth/sessao', c.colega.cookies)).statusCode).toBe(200);
  });

  it("a common user and the other customer's manager cannot deactivate this customer's colleague", async () => {
    const c = await cenario();
    const outro = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [c.a.id],
      unidades: [{ clienteId: c.a.id, unidadeId: c.a.unidadeId }],
    });
    expect((await desativar(outro.cookies, c.colega.usuario.id)).statusCode).toBe(403);
    expect((await desativar(c.gestorB.cookies, c.colega.usuario.id)).statusCode).toBe(404);
    expect(await estaAtivo(c.colega.usuario.id)).toBe(true);
  });
});

describe('invite an e-mail that already exists (no account enumeration)', () => {
  const corpo = (c: Awaited<ReturnType<typeof cenario>>, email: string) => ({
    email,
    clienteId: c.a.id,
    unidadeIds: [c.a.unidadeId],
  });

  it('answers exactly the same for a new e-mail and for e-mails that exist anywhere', async () => {
    const c = await cenario();
    const novo = await convidar(c.gestor.cookies, corpo(c, 'ninguem@teste.local'));
    const deOutroCliente = await convidar(c.gestor.cookies, corpo(c, c.deB.usuario.email));
    const daLoja = await convidar(c.gestor.cookies, corpo(c, c.tecnico.usuario.email));
    const doMesmoCliente = await convidar(c.gestor.cookies, corpo(c, c.colega.usuario.email));
    const doProprioGestor = await convidar(c.gestor.cookies, corpo(c, c.gestor.usuario.email));
    for (const r of [novo, deOutroCliente, daLoja, doMesmoCliente, doProprioGestor]) {
      expect(r.statusCode).toBe(202);
      expect(r.body).toBe(novo.body);
      expect(r.body).not.toMatch(/já|existe|uso|conta/i);
    }
  });

  it('the pending list looks the same in both cases (no hint through "Minha equipe")', async () => {
    const c = await cenario();
    await convidar(c.gestor.cookies, corpo(c, 'ninguem@teste.local'));
    await convidar(c.gestor.cookies, corpo(c, c.deB.usuario.email));
    const lista = (await get(t.app, '/api/equipe-cliente', c.gestor.cookies)).json();
    const pend = lista[0].convitesPendentes as { email: string; unidades: unknown[] }[];
    expect(pend.map((p) => p.email).sort()).toEqual(
      ['ninguem@teste.local', c.deB.usuario.email].sort(),
    );
    expect(new Set(pend.map((p) => JSON.stringify(Object.keys(p).sort()))).size).toBe(1);
    expect(new Set(pend.map((p) => p.unidades.length)).size).toBe(1);
  });

  it('only the address owner learns the difference: no link is sent for an existing account', async () => {
    const c = await cenario();
    await convidar(c.gestor.cookies, corpo(c, 'ninguem@teste.local'));
    await convidar(c.gestor.cookies, corpo(c, c.deB.usuario.email));
    const novo = t.mailer.para('ninguem@teste.local');
    const existente = t.mailer.para(c.deB.usuario.email);
    expect(novo).toHaveLength(1);
    expect(novo[0]?.texto).toContain('#token=');
    expect(existente).toHaveLength(1);
    expect(existente[0]?.texto).not.toContain('#token=');
    expect(existente[0]?.texto).not.toContain('Hospital A');
  });

  it('the same work is done in both cases: one invitation row, one audit record, one e-mail', async () => {
    const c = await cenario();
    await convidar(c.gestor.cookies, corpo(c, 'ninguem@teste.local'));
    await convidar(c.gestor.cookies, corpo(c, c.deB.usuario.email));
    expect(await totalConvites()).toBe(2);
    const audit = (await owner.db.select().from(auditoria)).filter(
      (x) => x.acao === 'convite_criado',
    );
    expect(audit).toHaveLength(2);
    expect(audit[0]?.detalhes).toEqual(audit[1]?.detalhes);
    expect(t.mailer.enviadas).toHaveLength(2);
  });

  it('never links the existing account to this customer, and the dead invitation cannot be used', async () => {
    const c = await cenario();
    await convidar(c.gestor.cookies, corpo(c, c.deB.usuario.email));
    const vinculos = await owner.db
      .select()
      .from(usuarioCliente)
      .where(eq(usuarioCliente.usuarioId, c.deB.usuario.id));
    expect(vinculos.map((v) => v.clienteId)).toEqual([c.b.id]);
    // The token of that invitation was never delivered to anyone. Even a guess fails.
    const r = await post(t.app, '/api/convites/aceitar', {
      token: 'a'.repeat(43),
      nome: 'Alguem',
      senha: 'uma-senha-bem-forte-123',
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects a malformed e-mail the same way for everyone (format only, no lookup)', async () => {
    const c = await cenario();
    const r = await convidar(c.gestor.cookies, corpo(c, 'isso-nao-e-email'));
    expect(r.statusCode).toBe(400);
    expect(await totalConvites()).toBe(0);
  });
});

describe('who can make someone a customer manager', () => {
  const marcar = (cookies: Record<string, string>, id: string, corpo: object) =>
    t.app.inject({
      method: 'PUT',
      url: `/api/usuarios/${id}/gestor-do-cliente`,
      payload: corpo,
      cookies,
      headers: { origin: 'http://localhost:5173' },
    });

  it('only the admin; a customer cannot promote anyone, itself included', async () => {
    const c = await cenario();
    const admin = await usuarioLogado(t.app, { perfis: ['admin'] });
    const gestorLoja = await usuarioLogado(t.app, { perfis: ['gestor'] });
    const corpo = { clienteId: c.a.id, eGestor: true };

    // Customers (manager or not) get the answer of an unknown route; the store manager, who
    // is team but lacks gerenciar_usuarios, gets 403.
    expect((await marcar(c.gestor.cookies, c.colega.usuario.id, corpo)).statusCode).toBe(404);
    expect((await marcar(c.colega.cookies, c.colega.usuario.id, corpo)).statusCode).toBe(404);
    expect((await marcar(gestorLoja.cookies, c.colega.usuario.id, corpo)).statusCode).toBe(403);
    expect((await marcar({}, c.colega.usuario.id, corpo)).statusCode).toBe(401);
    const antes = await owner.db
      .select()
      .from(usuarioCliente)
      .where(eq(usuarioCliente.usuarioId, c.colega.usuario.id));
    expect(antes[0]?.eGestorDoCliente).toBe(false);

    expect((await marcar(admin.cookies, c.colega.usuario.id, corpo)).statusCode).toBe(204);
    // The new manager gets the route at once (permissions are read on every request).
    expect((await get(t.app, '/api/equipe-cliente', c.colega.cookies)).statusCode).toBe(200);
    const reg = (await owner.db.select().from(auditoria)).filter(
      (x) => x.acao === 'permissoes_alteradas',
    );
    expect(reg[0]).toMatchObject({ usuarioId: admin.usuario.id, entidadeId: c.colega.usuario.id });
    expect(reg[0]?.detalhes).toEqual({
      permissoes_antes: [],
      permissoes_depois: ['gerenciar_equipe_cliente'],
    });

    // And can be taken away.
    expect(
      (await marcar(admin.cookies, c.colega.usuario.id, { clienteId: c.a.id, eGestor: false }))
        .statusCode,
    ).toBe(204);
    expect((await get(t.app, '/api/equipe-cliente', c.colega.cookies)).statusCode).toBe(403);
  });

  it('refuses a customer the person does not belong to, store users and unknown ids', async () => {
    const c = await cenario();
    const admin = await usuarioLogado(t.app, { perfis: ['admin'] });
    expect(
      (await marcar(admin.cookies, c.colega.usuario.id, { clienteId: c.b.id, eGestor: true }))
        .statusCode,
    ).toBe(404);
    expect(
      (await marcar(admin.cookies, c.tecnico.usuario.id, { clienteId: c.a.id, eGestor: true }))
        .statusCode,
    ).toBe(404);
    expect(
      (
        await marcar(admin.cookies, '44444444-4444-4444-8444-444444444444', {
          clienteId: c.a.id,
          eGestor: true,
        })
      ).statusCode,
    ).toBe(404);
  });

  it('the manager flag is not granted by a store profile or an individual permission', async () => {
    const c = await cenario();
    const admin = await usuarioLogado(t.app, { perfis: ['admin'] });
    const r = await t.app.inject({
      method: 'PUT',
      url: `/api/usuarios/${c.colega.usuario.id}/permissoes`,
      payload: { individuais: [{ permissao: 'gerenciar_equipe_cliente', concedida: true }] },
      cookies: admin.cookies,
      headers: { origin: 'http://localhost:5173' },
    });
    expect(r.statusCode).toBe(400);
    expect((await get(t.app, '/api/equipe-cliente', c.colega.cookies)).statusCode).toBe(403);
  });
});

describe('"Minha equipe" listing', () => {
  it('shows only the own customer, never secrets, and only units released to the manager', async () => {
    const c = await cenario();
    // A colleague who also has the unit the manager cannot see.
    await owner.db.insert(usuarioClienteUnidades).values({
      usuarioId: c.colega.usuario.id,
      clienteId: c.a.id,
      unidadeId: c.outraUnidadeA,
    });
    const r = await get(t.app, '/api/equipe-cliente', c.gestor.cookies);
    expect(r.statusCode).toBe(200);
    const [meu] = r.json();
    expect(meu.cliente.id).toBe(c.a.id);
    const emails = meu.membros.map((m: { email: string }) => m.email);
    expect(emails).toContain(c.colega.usuario.email);
    expect(emails).not.toContain(c.deB.usuario.email);
    expect(emails).not.toContain(c.tecnico.usuario.email);
    const corpo = r.body;
    expect(corpo).not.toContain(c.outraUnidadeA);
    expect(corpo).not.toContain('Filial sem acesso do gestor');
    expect(corpo).not.toMatch(/senha|mfa|token|hash/i);
    expect(corpo).not.toContain(c.b.id);
    const colega = meu.membros.find((m: { id: string }) => m.id === c.colega.usuario.id);
    expect(colega.unidades.map((u: { id: string }) => u.id)).toEqual([c.a.unidadeId]);
    expect(
      meu.membros.find((m: { id: string }) => m.id === c.gestor.usuario.id).podeDesativar,
    ).toBe(false);
    expect(colega.podeDesativar).toBe(true);
  });

  it('the other customer manager sees a different team', async () => {
    const c = await cenario();
    const [meu] = (await get(t.app, '/api/equipe-cliente', c.gestorB.cookies)).json();
    expect(meu.cliente.id).toBe(c.b.id);
    expect(meu.membros.map((m: { email: string }) => m.email)).not.toContain(
      c.colega.usuario.email,
    );
  });

  it('a deactivated manager loses the route at once', async () => {
    const c = await cenario();
    await owner.db
      .update(usuarios)
      .set({ ativo: false })
      .where(eq(usuarios.id, c.gestor.usuario.id));
    expect((await get(t.app, '/api/equipe-cliente', c.gestor.cookies)).statusCode).toBe(401);
  });
});
