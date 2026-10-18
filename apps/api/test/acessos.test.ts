// Step 13: the "Acessos" panel (David, 2026-10-18). Only for the customer manager. Shows logins,
// accepted invitations, deactivations, tickets opened, comments, confirmations, reopenings and
// downloads made by users of the manager's OWN customer, with date, time, user and action; no IP.
// Never the store team's actions, LGPD requests of colleagues, internal notes or another customer.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AcessoPortal } from '@glpi/shared';
import { auditoria, usuarioCliente, usuarios } from '../src/db/schema.js';
import { criarAppTeste, get, post, usuarioLogado, type AppTeste } from './helpers/app.js';
import { comoApp, criarCliente, encerrarConexoes, limparBanco, owner } from './helpers/db.js';
import { eq } from 'drizzle-orm';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});
beforeEach(limparBanco);

type Quem = Awaited<ReturnType<typeof usuarioLogado>>;
const IP_A = '203.0.113.11';
const IP_B = '198.51.100.22';

async function cenario() {
  const a = await criarCliente('Hospital A');
  const b = await criarCliente('Advocacia B');
  const naA = [{ clienteId: a.id, unidadeId: a.unidadeId }];
  const naB = [{ clienteId: b.id, unidadeId: b.unidadeId }];
  const gestorA = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: naA,
    gestorCliente: true,
  });
  const u1 = await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [a.id], unidades: naA });
  const u2 = await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [a.id], unidades: naA });
  const gestorB = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [b.id],
    unidades: naB,
    gestorCliente: true,
  });
  const b1 = await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [b.id], unidades: naB });
  const compartilhado = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id, b.id],
    unidades: [...naA, ...naB],
  });
  const admin = await usuarioLogado(t.app, { perfis: ['admin'] });
  const tecnico = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id, b.id] });
  const nomes: [Quem, string][] = [
    [gestorA, 'Gabriela Gestora A'],
    [u1, 'Ursula Primeira A'],
    [u2, 'Ulisses Segundo A'],
    [gestorB, 'Gilberto Gestor B'],
    [b1, 'Beatriz Usuaria B'],
    [compartilhado, 'Samuel Compartilhado'],
    [admin, 'Administradora Loja'],
    [tecnico, 'Tecnico Da Loja'],
  ];
  for (const [u, nome] of nomes)
    await owner.db.update(usuarios).set({ nome }).where(eq(usuarios.id, u.usuario.id));
  // The logins made by usuarioLogado are in the audit already. Start from a clean slate so the
  // matrix below is exact.
  await owner.db.execute(sql`delete from auditoria`);
  return { a, b, gestorA, u1, u2, gestorB, b1, compartilhado, admin, tecnico };
}
type Cen = Awaited<ReturnType<typeof cenario>>;

type Linha = {
  quem: Quem;
  acao: (typeof auditoria.$inferInsert)['acao'];
  cliente: string | null;
  ip?: string;
  alvo?: Quem;
  dispositivoNovo?: boolean;
};
async function registrar(linhas: Linha[]) {
  for (const l of linhas) {
    await owner.db.insert(auditoria).values({
      usuarioId: l.quem.usuario.id,
      acao: l.acao,
      clienteId: l.cliente,
      ip: l.ip ?? IP_A,
      entidade: l.alvo ? 'usuarios' : null,
      entidadeId: l.alvo?.usuario.id ?? null,
      detalhes: l.dispositivoNovo === undefined ? null : { dispositivo_novo: l.dispositivoNovo },
    });
    await new Promise((r) => setTimeout(r, 5)); // distinct times, so the order is checkable
  }
}
const painel = async (quem: Quem) => {
  const r = await get(t.app, '/api/portal/acessos', quem.cookies);
  expect(r.statusCode).toBe(200);
  return { corpo: r.body, itens: r.json() as AcessoPortal[] };
};

describe('what the customer manager sees', () => {
  it('logins, accepted invitations, deactivations, tickets, comments, confirmations, reopenings and downloads of the own customer', async () => {
    const x = await cenario();
    await registrar([
      { quem: x.u1, acao: 'login_sucesso', cliente: null, dispositivoNovo: false },
      { quem: x.u1, acao: 'login_sucesso', cliente: null, dispositivoNovo: true },
      { quem: x.u2, acao: 'convite_aceito', cliente: x.a.id },
      { quem: x.u1, acao: 'chamado_aberto', cliente: x.a.id },
      { quem: x.u1, acao: 'chamado_comentado', cliente: x.a.id },
      { quem: x.u2, acao: 'chamado_confirmado', cliente: x.a.id },
      { quem: x.u2, acao: 'chamado_reaberto', cliente: x.a.id },
      { quem: x.u1, acao: 'anexo_baixado', cliente: x.a.id },
      { quem: x.gestorA, acao: 'usuario_desativado', cliente: x.a.id, alvo: x.u2 },
    ]);
    const { itens } = await painel(x.gestorA);
    // Newest first.
    expect(itens.map((i) => [i.usuario, i.texto])).toEqual([
      ['Gabriela Gestora A', 'Desativou o acesso de Ulisses Segundo A'],
      ['Ursula Primeira A', 'Baixou um anexo'],
      ['Ulisses Segundo A', 'Reabriu um chamado'],
      ['Ulisses Segundo A', 'Confirmou a solução de um chamado'],
      ['Ursula Primeira A', 'Comentou em um chamado'],
      ['Ursula Primeira A', 'Abriu um chamado'],
      ['Ulisses Segundo A', 'Aceitou um convite e criou a conta'],
      ['Ursula Primeira A', 'Entrou em um dispositivo novo'],
      ['Ursula Primeira A', 'Entrou no sistema'],
    ]);
    for (const i of itens) {
      expect(Object.keys(i).sort()).toEqual(['quando', 'texto', 'usuario']);
      expect(Date.parse(i.quando)).not.toBeNaN();
    }
  });

  it('real actions appear: a login, a ticket opened and a comment, and the manager deactivating a colleague', async () => {
    const x = await cenario();
    // A fresh login of u1 (through the API) and a ticket and a comment of u1.
    const { entrar } = await import('./helpers/app.js');
    const cookies = await entrar(t.app, { email: x.u1.usuario.email, segredo: null });
    const aberto = await post(
      t.app,
      '/api/portal/chamados',
      {
        urgencia: 'media',
        titulo: 'Sem internet',
        descricao: 'Estamos sem internet no andar inteiro.',
      },
      cookies,
    );
    expect(aberto.statusCode).toBe(201);
    await post(
      t.app,
      `/api/portal/chamados/${aberto.json().id}/comentarios`,
      { texto: 'Pode ser urgente.' },
      cookies,
    );
    await post(
      t.app,
      `/api/equipe-cliente/usuarios/${x.u2.usuario.id}/desativar`,
      {},
      x.gestorA.cookies,
    );
    const { itens } = await painel(x.gestorA);
    const textos = itens.map((i) => `${i.usuario}: ${i.texto}`);
    // A login from a browser that never logged in before is a new device.
    expect(textos.some((t) => /^Ursula Primeira A: Entrou/.test(t))).toBe(true);
    expect(textos).toEqual(
      expect.arrayContaining([
        'Ursula Primeira A: Abriu um chamado',
        'Ursula Primeira A: Comentou em um chamado',
        'Gabriela Gestora A: Desativou o acesso de Ulisses Segundo A',
      ]),
    );
  });

  it('shows date, time, user and action, and NEVER an IP', async () => {
    const x = await cenario();
    await registrar([
      { quem: x.u1, acao: 'login_sucesso', cliente: null, ip: IP_A, dispositivoNovo: true },
      { quem: x.u1, acao: 'chamado_aberto', cliente: x.a.id, ip: '2001:db8::7' },
    ]);
    const { corpo } = await painel(x.gestorA);
    expect(corpo).not.toContain(IP_A);
    expect(corpo).not.toContain('2001:db8');
    expect(corpo).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
    expect(corpo).not.toMatch(
      /"ip"|inet|detalhes|dispositivo_novo|entidade|usuario_id|cliente_id/i,
    );
  });
});

describe('what it never shows', () => {
  async function comTudo(): Promise<Cen> {
    const x = await cenario();
    await registrar([
      // Shown (control).
      { quem: x.u1, acao: 'chamado_aberto', cliente: x.a.id },
      // The store team: nothing of it, even for this customer.
      { quem: x.admin, acao: 'usuario_desativado', cliente: x.a.id, alvo: x.u1 },
      { quem: x.admin, acao: 'login_sucesso', cliente: null },
      { quem: x.tecnico, acao: 'chamado_comentado', cliente: x.a.id },
      { quem: x.tecnico, acao: 'chamado_aberto', cliente: x.a.id },
      { quem: x.tecnico, acao: 'dado_sensivel_visualizado', cliente: x.a.id },
      { quem: x.tecnico, acao: 'anexo_baixado', cliente: x.a.id },
      // Colleagues' LGPD requests, consents, internal and security events, uploads.
      { quem: x.u1, acao: 'solicitacao_lgpd_criada', cliente: x.a.id },
      { quem: x.u1, acao: 'solicitacao_lgpd_atualizada', cliente: x.a.id },
      { quem: x.u1, acao: 'lgpd_copia_gerada', cliente: x.a.id },
      { quem: x.u1, acao: 'lgpd_copia_baixada', cliente: x.a.id },
      { quem: x.u1, acao: 'lgpd_exclusao_executada', cliente: x.a.id },
      { quem: x.u1, acao: 'consentimento_whatsapp_dado', cliente: x.a.id },
      { quem: x.u1, acao: 'consentimento_whatsapp_retirado', cliente: x.a.id },
      { quem: x.u1, acao: 'acesso_negado', cliente: x.a.id },
      { quem: x.u1, acao: 'anexo_enviado', cliente: x.a.id },
      { quem: x.u1, acao: 'anexo_recusado', cliente: x.a.id },
      { quem: x.u1, acao: 'logout', cliente: null },
      { quem: x.u1, acao: 'mfa_ativado', cliente: null },
      { quem: x.u1, acao: 'senha_redefinida', cliente: null },
      { quem: x.u1, acao: 'cliente_alterado', cliente: x.a.id },
      // Another customer: every kind, for its own people.
      { quem: x.b1, acao: 'login_sucesso', cliente: null },
      { quem: x.b1, acao: 'chamado_aberto', cliente: x.b.id, ip: IP_B },
      { quem: x.b1, acao: 'chamado_comentado', cliente: x.b.id },
      { quem: x.b1, acao: 'anexo_baixado', cliente: x.b.id },
      { quem: x.gestorB, acao: 'usuario_desativado', cliente: x.b.id, alvo: x.b1 },
      // A shared account: a login cannot be told apart, so neither manager sees it.
      { quem: x.compartilhado, acao: 'login_sucesso', cliente: null },
    ]);
    return x;
  }

  it('only the allowed kinds, only by customer users: no team action, no LGPD request, no internal event', async () => {
    const x = await comTudo();
    const { itens } = await painel(x.gestorA);
    expect(itens.map((i) => `${i.usuario}: ${i.texto}`)).toEqual([
      'Ursula Primeira A: Abriu um chamado',
    ]);
  });

  it('nothing of another customer, and nothing of the shared account login, for either manager', async () => {
    const x = await comTudo();
    const deA = await painel(x.gestorA);
    for (const proibido of [
      'Beatriz Usuaria B',
      'Gilberto Gestor B',
      'Samuel Compartilhado',
      'Advocacia B',
      IP_B,
    ]) {
      expect(deA.corpo, proibido).not.toContain(proibido);
    }
    const deB = await painel(x.gestorB);
    for (const proibido of [
      'Ursula Primeira A',
      'Gabriela Gestora A',
      'Samuel Compartilhado',
      'Hospital A',
      IP_A,
    ]) {
      expect(deB.corpo, proibido).not.toContain(proibido);
    }
    expect(deB.itens.map((i) => `${i.usuario}: ${i.texto}`).sort()).toEqual([
      'Beatriz Usuaria B: Abriu um chamado',
      'Beatriz Usuaria B: Baixou um anexo',
      'Beatriz Usuaria B: Comentou em um chamado',
      'Beatriz Usuaria B: Entrou no sistema',
      'Gilberto Gestor B: Desativou o acesso de Beatriz Usuaria B',
    ]);
  });

  it('an action of the shared account that belongs to the customer (a ticket) shows only to that customer', async () => {
    const x = await cenario();
    await registrar([{ quem: x.compartilhado, acao: 'chamado_aberto', cliente: x.a.id }]);
    expect((await painel(x.gestorA)).itens.map((i) => i.usuario)).toEqual(['Samuel Compartilhado']);
    expect((await painel(x.gestorB)).itens).toEqual([]);
  });
});

describe('who may open it', () => {
  it('the customer manager only: a common user, the store team and anonymous are refused', async () => {
    const x = await cenario();
    expect((await get(t.app, '/api/portal/acessos', x.u1.cookies)).statusCode).toBe(403);
    expect((await get(t.app, '/api/portal/acessos', x.admin.cookies)).statusCode).toBe(403);
    expect((await get(t.app, '/api/portal/acessos', x.tecnico.cookies)).statusCode).toBe(403);
    expect((await get(t.app, '/api/portal/acessos')).statusCode).toBe(401);
  });

  it('the database agrees: the function answers nothing to anyone who is not a manager', async () => {
    const x = await cenario();
    await registrar([{ quem: x.u1, acao: 'chamado_aberto', cliente: x.a.id }]);
    const vazio = async (id: string) =>
      (await comoApp(id, (tx) => tx.execute(sql`select * from portal_acessos(200)`))).rows;
    expect(await vazio(x.u1.usuario.id)).toEqual([]);
    expect(await vazio(x.admin.usuario.id)).toEqual([]);
    expect(await vazio(x.b1.usuario.id)).toEqual([]);
    expect((await vazio(x.gestorA.usuario.id)).length).toBe(1);
  });

  it('at the database, the function itself returns only the allowed kinds of action (not only the API filter)', async () => {
    const x = await cenario();
    const { auditoria: tabela } = await import('../src/db/schema.js');
    const todasAsAcoes = [
      'login_sucesso',
      'convite_aceito',
      'usuario_desativado',
      'chamado_aberto',
      'chamado_comentado',
      'chamado_confirmado',
      'chamado_reaberto',
      'anexo_baixado',
      'solicitacao_lgpd_criada',
      'solicitacao_lgpd_atualizada',
      'lgpd_copia_gerada',
      'lgpd_copia_baixada',
      'lgpd_exclusao_executada',
      'consentimento_whatsapp_dado',
      'anexo_enviado',
      'acesso_negado',
      'logout',
    ] as const;
    await registrar(todasAsAcoes.map((acao) => ({ quem: x.u1, acao, cliente: x.a.id })));
    const linhas = (
      await comoApp(x.gestorA.usuario.id, (tx) =>
        tx.execute(sql`select * from portal_acessos(500)`),
      )
    ).rows as { acao: string; usuario: string }[];
    expect(linhas.map((l) => l.acao).sort()).toEqual(
      [
        'anexo_baixado',
        'chamado_aberto',
        'chamado_comentado',
        'chamado_confirmado',
        'chamado_reaberto',
        'convite_aceito',
        'login_sucesso',
        'usuario_desativado',
      ].sort(),
    );
    void tabela;
  });

  it('a user who is a manager of ONE customer and a common user in another sees only the first', async () => {
    const x = await cenario();
    await owner.db
      .update(usuarioCliente)
      .set({ eGestorDoCliente: false })
      .where(eq(usuarioCliente.usuarioId, x.gestorB.usuario.id));
    await owner.db
      .insert(usuarioCliente)
      .values({ usuarioId: x.gestorA.usuario.id, clienteId: x.b.id });
    await registrar([
      { quem: x.u1, acao: 'chamado_aberto', cliente: x.a.id },
      { quem: x.b1, acao: 'chamado_aberto', cliente: x.b.id },
    ]);
    const { itens } = await painel(x.gestorA);
    expect(itens.map((i) => i.usuario)).toEqual(['Ursula Primeira A']);
  });
});

describe('the audit table is closed to customers (David, 2026-10-18)', () => {
  it('no customer user can read a single row, not even the customer manager of the same customer, IP included', async () => {
    const x = await cenario();
    // Every kind the OLD policy used to let the manager read, for the manager's own customer.
    await registrar(
      (
        [
          'login_sucesso',
          'chamado_aberto',
          'chamado_comentado',
          'chamado_confirmado',
          'chamado_reaberto',
          'anexo_baixado',
        ] as const
      ).map((acao) => ({ quem: x.u1, acao, cliente: x.a.id, ip: IP_A })),
    );
    for (const [nome, quem] of [
      ['manager of the same customer', x.gestorA],
      ['common user of the same customer', x.u1],
      ['manager of another customer', x.gestorB],
    ] as const) {
      const id = quem.usuario.id;
      expect(await comoApp(id, (tx) => tx.select().from(auditoria)), nome).toEqual([]);
      expect(
        (await comoApp(id, (tx) => tx.execute(sql`select ip from auditoria`))).rows,
        nome,
      ).toEqual([]);
      const contagem = await comoApp(id, (tx) =>
        tx.execute(sql`select count(*)::int as n from auditoria`),
      );
      expect((contagem.rows[0] as { n: number }).n, nome).toBe(0);
    }
  });

  it('the panel keeps working without that policy: it goes through the function, which holds no IP', async () => {
    const x = await cenario();
    await registrar([{ quem: x.u1, acao: 'chamado_aberto', cliente: x.a.id, ip: IP_A }]);
    const { itens, corpo } = await painel(x.gestorA);
    expect(itens.map((i) => `${i.usuario}: ${i.texto}`)).toEqual([
      'Ursula Primeira A: Abriu um chamado',
    ]);
    expect(corpo).not.toContain(IP_A);
  });

  it('the policies of the table are exactly the two of the store team: a new one (for example brought back by a future migration) fails here and needs a review', async () => {
    const r = await owner.db.execute(
      sql`select policyname, cmd, coalesce(qual, '') as qual, coalesce(with_check, '') as with_check
          from pg_policies where tablename = 'auditoria' order by policyname`,
    );
    const linhas = r.rows as {
      policyname: string;
      cmd: string;
      qual: string;
      with_check: string;
    }[];
    expect(linhas.map((l) => `${l.policyname}:${l.cmd}`)).toEqual([
      'auditoria_inserir:INSERT',
      'auditoria_ler:SELECT',
    ]);
    // The only read policy belongs to whoever may audit (team permission), with no customer branch.
    const leitura = linhas.find((l) => l.policyname === 'auditoria_ler')!;
    expect(leitura.qual).toContain('ver_auditoria');
    expect(leitura.qual).not.toMatch(/app_eh_cliente|app_clientes_gestor|app_usuario_do_cliente/);
    // And no policy mentions the customer manager anywhere.
    expect(JSON.stringify(linhas)).not.toMatch(
      /app_clientes_gestor|app_usuario_do_cliente|gestor_ler/,
    );
  });
});
