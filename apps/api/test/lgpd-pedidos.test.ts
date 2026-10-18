// Step 13 (docs/etapa-4.md, "Regras do passo 13"): the LGPD requests, from the person's "Meus dados"
// to the team's handling. Copy content and deletion have their own files (lgpd-copia, lgpd-exclusao).
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PRAZO_LGPD_DIAS, type LgpdPortal, type SolicitacaoLgpdEquipe } from '@glpi/shared';
import { executarTarefas } from '../src/chamados/tarefas.js';
import { TelegramFalso } from '../src/chamados/telegram.js';
import { MailerMemoria } from '../src/email/email.js';
import { auditoria, notificacoes, solicitacoesLgpd } from '../src/db/schema.js';
import { criarAppTeste, get, post, usuarioLogado, type AppTeste } from './helpers/app.js';
import {
  comoApp,
  criarCliente,
  encerrarConexoes,
  erroDoBanco,
  limparBanco,
  owner,
  sistema,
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

async function cenario() {
  const a = await criarCliente('Hospital A');
  const b = await criarCliente('Advocacia B');
  const na1 = [{ clienteId: a.id, unidadeId: a.unidadeId }];
  const titular = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: na1,
  });
  const colega = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: na1,
  });
  const gestorCliente = await usuarioLogado(t.app, {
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
  const gestorLoja = await usuarioLogado(t.app, { perfis: ['gestor'] });
  const admin = await usuarioLogado(t.app, { perfis: ['admin'] });
  const adminInativo = await usuarioLogado(t.app, { perfis: ['admin'], ativo: true });
  const tecnico = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] });
  return { a, b, titular, colega, gestorCliente, donoB, gestorLoja, admin, adminInativo, tecnico };
}

const pedir = (quem: { cookies: Record<string, string> }, tipo: string) =>
  post(t.app, '/api/portal/lgpd', { tipo }, quem.cookies);
const meus = async (quem: { cookies: Record<string, string> }) =>
  (await get(t.app, '/api/portal/lgpd', quem.cookies)).json() as LgpdPortal;
const fila = async (quem: { cookies: Record<string, string> }) =>
  (await get(t.app, '/api/lgpd', quem.cookies)).json() as SolicitacaoLgpdEquipe[];
const avisosLgpd = async () =>
  (await owner.db.select().from(notificacoes)).filter((n) => n.tipo === 'solicitacao_lgpd');

describe('the person asks', () => {
  it('a copy request starts as "Recebido", with the 15-day deadline shown as provisional', async () => {
    const x = await cenario();
    const r = await pedir(x.titular, 'copia');
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({
      tipo: 'copia',
      status: 'aberta',
      statusTexto: 'Recebido',
      motivoRecusa: null,
      copia: null,
    });
    const { prazoDias, prazoProvisorio, solicitacoes, validadeCopiaDias } = await meus(x.titular);
    expect(prazoDias).toBe(PRAZO_LGPD_DIAS);
    expect(prazoDias).toBe(15);
    expect(prazoProvisorio).toBe(true);
    expect(validadeCopiaDias).toBe(7);
    const [s] = solicitacoes;
    expect(Date.parse(s!.prazoEm) - Date.parse(s!.criadaEm)).toBe(15 * 86_400_000);
  });

  it('both kinds can be asked, once each while open; asking again is refused with a plain message', async () => {
    const x = await cenario();
    expect((await pedir(x.titular, 'copia')).statusCode).toBe(201);
    expect((await pedir(x.titular, 'exclusao')).statusCode).toBe(201);
    const outra = await pedir(x.titular, 'copia');
    expect(outra.statusCode).toBe(409);
    expect(outra.json().mensagem ?? outra.body).toContain(
      'Você já tem um pedido igual em andamento',
    );
    expect((await meus(x.titular)).solicitacoes).toHaveLength(2);
  });

  it('only "copia" and "exclusao", and nothing else in the body (a person cannot ask for another person)', async () => {
    const x = await cenario();
    for (const corpo of [
      { tipo: 'outra' },
      {},
      { tipo: 'copia', usuarioId: x.colega.usuario.id },
      { tipo: 'copia', clienteId: x.b.id },
      { tipo: 'copia', status: 'concluida' },
      { tipo: 'copia', copiaConteudo: { x: 1 } },
    ]) {
      expect(
        (await post(t.app, '/api/portal/lgpd', corpo, x.titular.cookies)).statusCode,
        JSON.stringify(corpo),
      ).toBe(400);
    }
    expect(await owner.db.select().from(solicitacoesLgpd)).toEqual([]);
  });

  it('is recorded in the audit, and the person sees only their own requests', async () => {
    const x = await cenario();
    await pedir(x.titular, 'copia');
    await pedir(x.colega, 'exclusao');
    const aud = (await owner.db.select().from(auditoria)).filter(
      (a) => a.acao === 'solicitacao_lgpd_criada',
    );
    expect(aud.map((a) => a.usuarioId).sort()).toEqual(
      [x.titular.usuario.id, x.colega.usuario.id].sort(),
    );
    expect((await meus(x.titular)).solicitacoes.map((s) => s.tipo)).toEqual(['copia']);
    expect((await meus(x.colega)).solicitacoes.map((s) => s.tipo)).toEqual(['exclusao']);
  });

  it('the customer manager does NOT see the requests of colleagues, nor another customer does', async () => {
    const x = await cenario();
    await pedir(x.titular, 'copia');
    await pedir(x.colega, 'exclusao');
    expect((await meus(x.gestorCliente)).solicitacoes).toEqual([]);
    expect((await meus(x.donoB)).solicitacoes).toEqual([]);
    // The database agrees: a manager reads no row that is not their own.
    const linhas = await comoApp(x.gestorCliente.usuario.id, (tx) =>
      tx.select().from(solicitacoesLgpd),
    );
    expect(linhas).toEqual([]);
  });

  it('team users cannot use the person routes, anonymous gets 401', async () => {
    const x = await cenario();
    expect((await get(t.app, '/api/portal/lgpd', x.gestorLoja.cookies)).statusCode).toBe(403);
    expect((await pedir(x.admin, 'copia')).statusCode).toBe(403);
    expect((await get(t.app, '/api/portal/lgpd')).statusCode).toBe(401);
  });
});

describe('who is told about a new request: the store manager and the active admins, never Telegram', () => {
  it('notifies the store manager and the admins, and nobody else', async () => {
    const x = await cenario();
    await pedir(x.titular, 'copia');
    const avisos = await avisosLgpd();
    const quem = avisos
      .filter((n) => n.canal === 'painel')
      .map((n) => n.destinatarioId)
      .sort();
    expect(quem).toEqual(
      [x.gestorLoja.usuario.id, x.admin.usuario.id, x.adminInativo.usuario.id].sort(),
    );
    for (const proibido of [x.tecnico, x.gestorCliente, x.colega, x.titular, x.donoB]) {
      expect(quem, proibido.usuario.id).not.toContain(proibido.usuario.id);
    }
  });

  it('a deactivated admin is not told', async () => {
    const x = await cenario();
    const { usuarios } = await import('../src/db/schema.js');
    await owner.db
      .update(usuarios)
      .set({ ativo: false })
      .where(eq(usuarios.id, x.adminInativo.usuario.id));
    await pedir(x.titular, 'copia');
    const quem = (await avisosLgpd()).map((n) => n.destinatarioId);
    expect(quem).not.toContain(x.adminInativo.usuario.id);
    expect(quem).toContain(x.admin.usuario.id);
  });

  it('NOTHING about a request goes to Telegram: no queued message and nothing delivered', async () => {
    const x = await cenario();
    await pedir(x.titular, 'copia');
    await pedir(x.titular, 'exclusao');
    const todas = await owner.db.select().from(notificacoes);
    expect(todas.filter((n) => n.canal === 'telegram')).toEqual([]);
    const telegram = new TelegramFalso();
    await executarTarefas(
      {
        db: sistema.db,
        telegram,
        appUrl: 'http://localhost:5173',
        maxTentativas: 5,
        mailer: new MailerMemoria(),
      },
      new Date(),
    );
    expect(telegram.mensagens).toEqual([]);
  });

  it('the team bell points the notice to the requests screen, not to a ticket', async () => {
    const x = await cenario();
    await pedir(x.titular, 'copia');
    const lista = (await get(t.app, '/api/notificacoes', x.gestorLoja.cookies)).json();
    const aviso = lista.find((n: { tipo: string }) => n.tipo === 'solicitacao_lgpd');
    expect(aviso).toBeDefined();
    expect(aviso.chamadoId).toBeNull();
  });
});

describe('the team handles it', () => {
  it('store manager and admin can list; technician, customer manager and customers cannot', async () => {
    const x = await cenario();
    await pedir(x.titular, 'copia');
    for (const quem of [x.gestorLoja, x.admin]) {
      const l = await fila(quem);
      expect(l).toHaveLength(1);
      expect(l[0]).toMatchObject({ tipo: 'copia', status: 'aberta', atrasada: false });
      expect(l[0]?.pessoa.email).toBe(x.titular.usuario.email);
    }
    const desconhecida = await get(t.app, '/api/nao-existe', x.titular.cookies);
    expect((await get(t.app, '/api/lgpd', x.tecnico.cookies)).statusCode).toBe(403);
    for (const quem of [x.titular, x.gestorCliente, x.donoB]) {
      const r = await get(t.app, '/api/lgpd', quem.cookies);
      expect(r.statusCode).toBe(404);
      expect(r.body).toBe(desconhecida.body);
    }
    expect((await get(t.app, '/api/lgpd')).statusCode).toBe(401);
  });

  it('a request past the provisional deadline is flagged as late', async () => {
    const x = await cenario();
    // A request made 16 days ago (the date of a request cannot be changed afterwards, so it is
    // inserted already old).
    await owner.db.insert(solicitacoesLgpd).values({
      clienteId: x.a.id,
      usuarioId: x.titular.usuario.id,
      tipo: 'copia',
      criadaEm: new Date(Date.now() - 16 * 86_400_000),
    });
    expect((await fila(x.gestorLoja))[0]?.atrasada).toBe(true);
  });

  it('analysing moves it to "Em análise" and the person sees it', async () => {
    const x = await cenario();
    const id = (await pedir(x.titular, 'copia')).json().id as string;
    expect(
      (await post(t.app, `/api/lgpd/${id}/analisar`, {}, x.gestorLoja.cookies)).statusCode,
    ).toBe(204);
    expect((await meus(x.titular)).solicitacoes[0]).toMatchObject({
      status: 'em_andamento',
      statusTexto: 'Em análise',
    });
    // Analysing twice is refused: it is no longer "recebido".
    expect(
      (await post(t.app, `/api/lgpd/${id}/analisar`, {}, x.gestorLoja.cookies)).statusCode,
    ).toBe(409);
  });

  it('refusing needs a reason, shows it to the person, and ends the request', async () => {
    const x = await cenario();
    const id = (await pedir(x.titular, 'exclusao')).json().id as string;
    const curto = await post(t.app, `/api/lgpd/${id}/recusar`, { motivo: 'não' }, x.admin.cookies);
    expect(curto.statusCode).toBe(400);
    const motivo = 'Os chamados precisam ser mantidos por obrigação de retenção.';
    expect(
      (await post(t.app, `/api/lgpd/${id}/recusar`, { motivo }, x.admin.cookies)).statusCode,
    ).toBe(204);
    const [s] = (await meus(x.titular)).solicitacoes;
    expect(s).toMatchObject({ status: 'recusada', statusTexto: 'Recusado', motivoRecusa: motivo });
    expect(s?.encerradaEm).not.toBeNull();
    // A refused request is closed: nothing moves it again, and the person can ask anew.
    expect((await post(t.app, `/api/lgpd/${id}/analisar`, {}, x.admin.cookies)).statusCode).toBe(
      409,
    );
    expect(
      (await post(t.app, `/api/lgpd/${id}/recusar`, { motivo }, x.admin.cookies)).statusCode,
    ).toBe(409);
    expect((await pedir(x.titular, 'exclusao')).statusCode).toBe(201);
  });

  it('the reason is only shown for a refused request, and the internal notes never reach the person', async () => {
    const x = await cenario();
    const id = (await pedir(x.titular, 'copia')).json().id as string;
    await owner.db
      .update(solicitacoesLgpd)
      .set({ observacoesInternas: 'NOTA-INTERNA-DA-EQUIPE-SECRETA' })
      .where(eq(solicitacoesLgpd.id, id));
    const r = await get(t.app, '/api/portal/lgpd', x.titular.cookies);
    expect(r.body).not.toContain('NOTA-INTERNA-DA-EQUIPE-SECRETA');
    expect(r.body).not.toMatch(/observacoes|copiaConteudo|copia_conteudo/);
  });

  it('an unknown request answers 404 on every action', async () => {
    const x = await cenario();
    const inexistente = '77777777-7777-4777-8777-777777777777';
    for (const [rota, corpo] of [
      ['analisar', {}],
      ['recusar', { motivo: 'Motivo qualquer da recusa.' }],
      ['gerar-copia', {}],
      ['executar-exclusao', { confirmar: true }],
    ] as const) {
      expect(
        (await post(t.app, `/api/lgpd/${inexistente}/${rota}`, corpo, x.admin.cookies)).statusCode,
        rota,
      ).toBe(404);
    }
  });

  it('actions need the team permission: the technician is refused', async () => {
    const x = await cenario();
    const id = (await pedir(x.titular, 'copia')).json().id as string;
    for (const rota of ['analisar', 'gerar-copia']) {
      expect(
        (await post(t.app, `/api/lgpd/${id}/${rota}`, {}, x.tecnico.cookies)).statusCode,
        rota,
      ).toBe(403);
    }
    expect((await meus(x.titular)).solicitacoes[0]?.status).toBe('aberta');
  });

  it('deleting needs an explicit confirmation in the body', async () => {
    const x = await cenario();
    const id = (await pedir(x.titular, 'exclusao')).json().id as string;
    await post(t.app, `/api/lgpd/${id}/analisar`, {}, x.admin.cookies);
    for (const corpo of [{}, { confirmar: false }, { confirmar: 'sim' }]) {
      expect(
        (await post(t.app, `/api/lgpd/${id}/executar-exclusao`, corpo, x.admin.cookies)).statusCode,
        JSON.stringify(corpo),
      ).toBe(400);
    }
  });

  it('the kind decides the action: a copy request cannot be "deleted" and the reverse', async () => {
    const x = await cenario();
    const copia = (await pedir(x.titular, 'copia')).json().id as string;
    const exclusao = (await pedir(x.titular, 'exclusao')).json().id as string;
    for (const id of [copia, exclusao])
      await post(t.app, `/api/lgpd/${id}/analisar`, {}, x.admin.cookies);
    expect(
      (
        await post(
          t.app,
          `/api/lgpd/${copia}/executar-exclusao`,
          { confirmar: true },
          x.admin.cookies,
        )
      ).statusCode,
    ).toBe(409);
    expect(
      (await post(t.app, `/api/lgpd/${exclusao}/gerar-copia`, {}, x.admin.cookies)).statusCode,
    ).toBe(409);
  });

  it('an action needs the request to be "Em análise" first', async () => {
    const x = await cenario();
    const copia = (await pedir(x.titular, 'copia')).json().id as string;
    const exclusao = (await pedir(x.titular, 'exclusao')).json().id as string;
    expect(
      (await post(t.app, `/api/lgpd/${copia}/gerar-copia`, {}, x.admin.cookies)).statusCode,
    ).toBe(409);
    expect(
      (
        await post(
          t.app,
          `/api/lgpd/${exclusao}/executar-exclusao`,
          { confirmar: true },
          x.admin.cookies,
        )
      ).statusCode,
    ).toBe(409);
  });
});

describe('the database keeps the rules even without the API', () => {
  it('"concluída" cannot be set directly, only by the two functions', async () => {
    const x = await cenario();
    const id = (await pedir(x.titular, 'copia')).json().id as string;
    await post(t.app, `/api/lgpd/${id}/analisar`, {}, x.admin.cookies);
    const msg = await erroDoBanco(
      comoApp(x.admin.usuario.id, (tx) =>
        tx
          .update(solicitacoesLgpd)
          .set({ status: 'concluida', concluidaEm: new Date() })
          .where(eq(solicitacoesLgpd.id, id)),
      ),
    );
    expect(msg).toContain('solicitacao_transicao');
  });

  it('the copy cannot be written or changed by the application role', async () => {
    const x = await cenario();
    const id = (await pedir(x.titular, 'copia')).json().id as string;
    await post(t.app, `/api/lgpd/${id}/analisar`, {}, x.admin.cookies);
    const msg = await erroDoBanco(
      comoApp(x.admin.usuario.id, (tx) =>
        tx
          .update(solicitacoesLgpd)
          .set({
            copiaConteudo: { falso: true },
            copiaGeradaEm: new Date(),
            copiaExpiraEm: new Date(Date.now() + 1e9),
          })
          .where(eq(solicitacoesLgpd.id, id)),
      ),
    );
    expect(msg).toMatch(/permission denied/i);
  });

  it('even the owner role cannot write the copy outside the function (the trigger guards it too)', async () => {
    const x = await cenario();
    const id = (await pedir(x.titular, 'copia')).json().id as string;
    const msg = await erroDoBanco(
      owner.db
        .update(solicitacoesLgpd)
        .set({
          copiaConteudo: { falso: true },
          copiaGeradaEm: new Date(),
          copiaExpiraEm: new Date(Date.now() + 1e9),
        })
        .where(eq(solicitacoesLgpd.id, id)),
    );
    expect(msg).toContain('solicitacao_copia_so_pela_funcao');
  });

  it('a customer cannot create a request that is already concluded, refused or carries a copy', async () => {
    const x = await cenario();
    for (const valores of [
      { status: 'concluida' as const, concluidaEm: new Date() },
      { observacoesInternas: 'x' },
      { motivoRecusa: 'Motivo qualquer qualquer' },
      { copiaConteudo: { a: 1 }, copiaGeradaEm: new Date(), copiaExpiraEm: new Date() },
    ]) {
      const msg = await erroDoBanco(
        comoApp(x.titular.usuario.id, (tx) =>
          tx.insert(solicitacoesLgpd).values({
            clienteId: x.a.id,
            usuarioId: x.titular.usuario.id,
            tipo: 'copia',
            ...valores,
          }),
        ),
      );
      expect(msg, JSON.stringify(valores)).toMatch(/row-level security|violates|permission/i);
    }
  });

  it('a request of someone else cannot be created in their name', async () => {
    const x = await cenario();
    const msg = await erroDoBanco(
      comoApp(x.titular.usuario.id, (tx) =>
        tx
          .insert(solicitacoesLgpd)
          .values({ clienteId: x.a.id, usuarioId: x.colega.usuario.id, tipo: 'exclusao' }),
      ),
    );
    expect(msg).toMatch(/row-level security/i);
  });

  it('every change of a request is written to the audit by the database', async () => {
    const x = await cenario();
    const id = (await pedir(x.titular, 'exclusao')).json().id as string;
    await post(t.app, `/api/lgpd/${id}/analisar`, {}, x.admin.cookies);
    await post(
      t.app,
      `/api/lgpd/${id}/recusar`,
      { motivo: 'Há obrigação de retenção dos registros.' },
      x.admin.cookies,
    );
    const aud = (await owner.db.select().from(auditoria)).filter(
      (a) => a.acao === 'solicitacao_lgpd_atualizada',
    );
    expect(aud).toHaveLength(2);
    expect(JSON.stringify(aud)).not.toContain('obrigação de retenção'); // the reason itself is not copied to the audit
  });
});
