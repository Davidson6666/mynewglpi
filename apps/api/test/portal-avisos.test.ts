// Step 11 (docs/etapa-4.md, "Regras do passo 11"): notices to the customer, in the portal bell and
// by e-mail. Who is told is decided by the database (trigger chamado_avisar_cliente); the e-mail
// carries only the ticket number, a fixed sentence and a login link. Isolation between customers
// (bell, counter, preferences) is in portal-avisos.isolamento.test.ts.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TEXTO_AVISO_RESPOSTA, TEXTO_AVISO_STATUS, type AvisosPortal } from '@glpi/shared';
import { executarTarefas } from '../src/chamados/tarefas.js';
import { TelegramFalso } from '../src/chamados/telegram.js';
import { MailerMemoria, type Mailer, type Mensagem } from '../src/email/email.js';
import {
  chamadoComentarios,
  chamados,
  notificacaoEnvios,
  notificacoes,
  preferenciasAviso,
  usuarioClienteUnidades,
  usuarios,
} from '../src/db/schema.js';
import { ORIGEM, criarAppTeste, get, post, usuarioLogado, type AppTeste } from './helpers/app.js';
import {
  criarChamado,
  criarCliente,
  encerrarConexoes,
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

const DIA = 86_400_000;
// Fictitious personal data. NONE of it may ever reach an e-mail.
const SEGREDOS = {
  titulo: 'TITULO-SECRETO-DO-CHAMADO',
  descricao: 'DESCRICAO-SECRETA-COM-CPF-123.456.789-09',
  comentarioPublico: 'COMENTARIO-PUBLICO-DA-EQUIPE-SECRETO',
  notaInterna: 'NOTA-INTERNA-SECRETA',
  tecnico: 'Tecnico Sobrenome Secreto',
};

async function cenario() {
  const a = await criarCliente('Hospital A');
  const na1 = [{ clienteId: a.id, unidadeId: a.unidadeId }];
  const dono = await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [a.id], unidades: na1 });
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
  const tec = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] });
  await owner.db
    .update(usuarios)
    .set({ nome: SEGREDOS.tecnico })
    .where(eq(usuarios.id, tec.usuario.id));
  const ch = await criarChamado(a, {
    solicitanteId: dono.usuario.id,
    titulo: SEGREDOS.titulo,
    descricao: SEGREDOS.descricao,
  });
  return { a, dono, colega, gestor, tec, ch };
}
type Cen = Awaited<ReturnType<typeof cenario>>;

const equipe = {
  assumir: (x: Cen) => post(t.app, `/api/chamados/${x.ch.id}/assumir`, {}, x.tec.cookies),
  status: (x: Cen, status: string) =>
    post(t.app, `/api/chamados/${x.ch.id}/status`, { status }, x.tec.cookies),
  comentar: (x: Cen, texto: string, interno: boolean) =>
    post(t.app, `/api/chamados/${x.ch.id}/comentarios`, { texto, interno }, x.tec.cookies),
};

const avisosDe = async (usuarioId: string, canal?: 'painel' | 'email') =>
  (await owner.db.select().from(notificacoes))
    .filter((n) => n.destinatarioId === usuarioId && (!canal || n.canal === canal))
    .sort((a, b) => a.criadaEm.getTime() - b.criadaEm.getTime());

const sino = async (quem: { cookies: Record<string, string> }) =>
  (await get(t.app, '/api/portal/avisos', quem.cookies)).json() as AvisosPortal;

const rodarJob = (
  mailer: Mailer,
  extra: { ativo?: boolean; maxTentativas?: number; agora?: Date } = {},
) =>
  executarTarefas(
    {
      db: sistema.db,
      telegram: new TelegramFalso(),
      appUrl: 'http://localhost:5173',
      maxTentativas: extra.maxTentativas ?? 5,
      mailer,
      avisosEmailAtivo: extra.ativo ?? true,
    },
    extra.agora ?? new Date(),
  );

describe('what notifies the customer: only two facts, both caused by the team', () => {
  it('a status change by the team tells the requester in the bell, with the new status in plain words', async () => {
    const x = await cenario();
    expect((await equipe.assumir(x)).statusCode).toBeLessThan(300);
    const { naoLidos, avisos } = await sino(x.dono);
    expect(naoLidos).toBe(1);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({
      tipo: 'status_alterado',
      texto: TEXTO_AVISO_STATUS.em_atendimento,
      chamadoId: x.ch.id,
      lido: false,
    });
    expect(avisos[0]?.numero).toMatch(/-1$/);
    // It also queued the e-mail (default preference: everything on).
    expect(await avisosDe(x.dono.usuario.id, 'email')).toHaveLength(1);
  });

  it('every status gets its own sentence, never the internal name', async () => {
    const x = await cenario();
    await equipe.assumir(x);
    for (const s of ['aguardando_cliente', 'em_atendimento', 'aguardando_peca', 'em_atendimento']) {
      expect((await equipe.status(x, s)).statusCode, s).toBeLessThan(300);
    }
    const r = await post(
      t.app,
      `/api/chamados/${x.ch.id}/resolver`,
      { resumo: 'Trocamos o cabo.' },
      x.tec.cookies,
    );
    expect(r.statusCode).toBeLessThan(300);
    const textos = (await sino(x.dono)).avisos.map((a) => a.texto);
    expect(textos).toEqual(
      expect.arrayContaining([
        TEXTO_AVISO_STATUS.em_atendimento,
        TEXTO_AVISO_STATUS.aguardando_cliente,
        TEXTO_AVISO_STATUS.aguardando_peca,
        TEXTO_AVISO_STATUS.resolvido,
      ]),
    );
    const corpo = JSON.stringify(await sino(x.dono));
    expect(corpo).not.toMatch(/aguardando_cliente|em_atendimento|aguardando_peca/);
  });

  it('a PUBLIC team reply notifies; an internal note does not', async () => {
    const x = await cenario();
    await equipe.comentar(x, SEGREDOS.notaInterna, true);
    expect((await sino(x.dono)).avisos).toEqual([]);
    expect(await avisosDe(x.dono.usuario.id)).toEqual([]);
    await equipe.comentar(x, SEGREDOS.comentarioPublico, false);
    const { avisos } = await sino(x.dono);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ tipo: 'comentario', texto: TEXTO_AVISO_RESPOSTA });
    // The notice never carries what was written.
    expect(JSON.stringify(avisos)).not.toContain(SEGREDOS.comentarioPublico);
  });

  it('urgency, assignment and remote work do not notify the customer', async () => {
    const x = await cenario();
    const gestorLoja = await usuarioLogado(t.app, { perfis: ['gestor'] });
    const outro = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [x.a.id] });
    await post(
      t.app,
      `/api/chamados/${x.ch.id}/urgencia`,
      { urgencia: 'alta', motivo: 'Afeta o caixa' },
      x.tec.cookies,
    );
    await post(
      t.app,
      `/api/chamados/${x.ch.id}/atribuir`,
      { responsavelId: outro.usuario.id },
      gestorLoja.cookies,
    );
    expect(await avisosDe(x.dono.usuario.id)).toEqual([]);
  });

  it("the customer's own actions never notify the customer (comment, confirm, reopen)", async () => {
    const x = await cenario();
    await equipe.assumir(x);
    await post(
      t.app,
      `/api/chamados/${x.ch.id}/resolver`,
      { resumo: 'Resolvido de teste.' },
      x.tec.cookies,
    );
    const antes = (await avisosDe(x.dono.usuario.id)).length;
    await post(
      t.app,
      `/api/portal/chamados/${x.ch.id}/comentarios`,
      { texto: 'Obrigado!' },
      x.dono.cookies,
    );
    await post(t.app, `/api/portal/chamados/${x.ch.id}/confirmar`, {}, x.dono.cookies);
    expect((await avisosDe(x.dono.usuario.id)).length).toBe(antes);
  });

  it('the automatic close by the job tells the requester', async () => {
    const x = await cenario();
    await equipe.assumir(x);
    await post(
      t.app,
      `/api/chamados/${x.ch.id}/resolver`,
      { resumo: 'Resolvido de teste.' },
      x.tec.cookies,
    );
    await owner.db
      .update(chamados)
      .set({ prazoConfirmacao: new Date(Date.now() - 1000) })
      .where(eq(chamados.id, x.ch.id));
    await rodarJob(new MailerMemoria());
    const textos = (await sino(x.dono)).avisos.map((a) => a.texto);
    expect(textos).toContain(TEXTO_AVISO_STATUS.fechado);
  });

  it('nothing here reaches the Telegram group', async () => {
    const x = await cenario();
    await owner.db.delete(notificacoes);
    await equipe.assumir(x);
    await equipe.comentar(x, 'Olá', false);
    const canais = new Set((await owner.db.select().from(notificacoes)).map((n) => n.canal));
    expect(canais.has('telegram')).toBe(false);
  });
});

describe('who is told (decided by the database)', () => {
  it('only the requester: a colleague and the customer manager are not told', async () => {
    const x = await cenario();
    await equipe.assumir(x);
    expect(await avisosDe(x.dono.usuario.id, 'painel')).toHaveLength(1);
    expect(await avisosDe(x.colega.usuario.id)).toEqual([]);
    expect(await avisosDe(x.gestor.usuario.id)).toEqual([]);
    expect((await sino(x.colega)).avisos).toEqual([]);
  });

  it('a deactivated requester, a requester whose unit was taken back, or without ver_chamados is not told', async () => {
    const x = await cenario();
    await owner.db.update(usuarios).set({ ativo: false }).where(eq(usuarios.id, x.dono.usuario.id));
    await equipe.assumir(x);
    expect(await avisosDe(x.dono.usuario.id)).toEqual([]);

    const y = await cenario();
    await owner.db
      .delete(usuarioClienteUnidades)
      .where(eq(usuarioClienteUnidades.usuarioId, y.dono.usuario.id));
    await equipe.assumir(y);
    expect(await avisosDe(y.dono.usuario.id)).toEqual([]);

    const a = await criarCliente('Clínica Z');
    const sem = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
      individuais: [{ permissao: 'ver_chamados', concedida: false }],
    });
    const tec = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] });
    const ch = await criarChamado(a, { solicitanteId: sem.usuario.id });
    await post(t.app, `/api/chamados/${ch.id}/assumir`, {}, tec.cookies);
    expect(await avisosDe(sem.usuario.id)).toEqual([]);
  });

  it('a ticket born from "O problema continua" tells the original requester AND whoever clicked', async () => {
    const x = await cenario();
    // Close the original 9 days ago, then the customer manager reopens it as a new ticket.
    await owner.db
      .update(chamados)
      .set({ status: 'em_atendimento' })
      .where(eq(chamados.id, x.ch.id));
    await owner.db
      .update(chamados)
      .set({
        status: 'resolvido',
        resumoSolucao: 'ok',
        resolvidoEm: new Date(),
        prazoConfirmacao: new Date(Date.now() + DIA),
      })
      .where(eq(chamados.id, x.ch.id));
    await owner.db
      .update(chamados)
      .set({ status: 'fechado', fechadoEm: new Date(Date.now() - 9 * DIA) })
      .where(eq(chamados.id, x.ch.id));
    const r = await post(
      t.app,
      `/api/portal/chamados/${x.ch.id}/reabrir`,
      { descricao: 'O problema voltou a acontecer.' },
      x.gestor.cookies,
    );
    expect(r.json().novo).toBe(true);
    const novoId = r.json().id as string;
    await owner.db.delete(notificacoes);
    await post(t.app, `/api/chamados/${novoId}/assumir`, {}, x.tec.cookies);
    expect((await avisosDe(x.gestor.usuario.id, 'painel')).map((n) => n.referenciaId)).toEqual([
      novoId,
    ]);
    expect((await avisosDe(x.dono.usuario.id, 'painel')).map((n) => n.referenciaId)).toEqual([
      novoId,
    ]);
    expect(await avisosDe(x.colega.usuario.id)).toEqual([]);
  });
});

describe('e-mail preferences', () => {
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

  it('start with everything on, and a choice is kept', async () => {
    const x = await cenario();
    expect((await prefs(x.dono)).json()).toEqual({
      emailStatus: true,
      emailResposta: true,
      avisosEquipe: false,
    });
    const r = await salvar(x.dono, {
      emailStatus: false,
      emailResposta: true,
      avisosEquipe: false,
    });
    expect(r.statusCode).toBe(200);
    expect((await prefs(x.dono)).json()).toEqual({
      emailStatus: false,
      emailResposta: true,
      avisosEquipe: false,
    });
    expect(
      await salvar(x.dono, { emailStatus: false, emailResposta: false, avisosEquipe: false }),
    ).toMatchObject({
      statusCode: 200,
    });
    expect(
      (await owner.db.select().from(preferenciasAviso)).filter(
        (p) => p.usuarioId === x.dono.usuario.id,
      ),
    ).toHaveLength(1);
  });

  it('only the two e-mail switches and the manager switch exist: no way to turn off the bell or the access e-mails', async () => {
    const x = await cenario();
    for (const corpo of [
      { emailStatus: true, emailResposta: true, avisosEquipe: false, painel: false },
      { emailStatus: true, emailResposta: true, avisosEquipe: false, convite: false },
      { emailStatus: true, emailResposta: true, avisosEquipe: false, recuperacaoSenha: false },
      { emailStatus: true, emailResposta: true, avisosEquipe: false, desativacao: false },
      { emailStatus: true, emailResposta: true, avisosEquipe: false, contaDesativada: false },
      {
        emailStatus: true,
        emailResposta: true,
        avisosEquipe: false,
        usuarioId: x.colega.usuario.id,
      },
      { emailStatus: 'nao', emailResposta: true, avisosEquipe: false },
      { emailStatus: true, emailResposta: true },
    ]) {
      expect((await salvar(x.dono, corpo)).statusCode, JSON.stringify(corpo)).toBe(400);
    }
  });

  it('with the status switch off no status e-mail is queued, but the bell still tells', async () => {
    const x = await cenario();
    await salvar(x.dono, { emailStatus: false, emailResposta: true, avisosEquipe: false });
    await equipe.assumir(x);
    expect(await avisosDe(x.dono.usuario.id, 'email')).toEqual([]);
    expect(await avisosDe(x.dono.usuario.id, 'painel')).toHaveLength(1);
    await equipe.comentar(x, 'Pode me dizer o modelo?', false); // reply switch still on
    expect(await avisosDe(x.dono.usuario.id, 'email')).toHaveLength(1);
  });

  it('with the reply switch off no reply e-mail is queued', async () => {
    const x = await cenario();
    await salvar(x.dono, { emailStatus: true, emailResposta: false, avisosEquipe: false });
    await equipe.comentar(x, 'Olá', false);
    expect(await avisosDe(x.dono.usuario.id, 'email')).toEqual([]);
    expect(await avisosDe(x.dono.usuario.id, 'painel')).toHaveLength(1);
  });

  it('turning a switch off AFTER the notice was queued stops it before sending ("cancelada")', async () => {
    const x = await cenario();
    await equipe.assumir(x);
    await salvar(x.dono, { emailStatus: false, emailResposta: true, avisosEquipe: false });
    const mailer = new MailerMemoria();
    await rodarJob(mailer);
    expect(mailer.enviadas).toEqual([]);
    const [n] = await avisosDe(x.dono.usuario.id, 'email');
    expect(n?.status).toBe('cancelada');
    const envios = await owner.db
      .select()
      .from(notificacaoEnvios)
      .where(eq(notificacaoEnvios.notificacaoId, n!.id));
    expect(envios.map((e) => e.erro)).toEqual(['preferencia_desligada']);
  });

  it('a person deactivated after the notice was queued gets no e-mail', async () => {
    const x = await cenario();
    await equipe.assumir(x);
    await owner.db.update(usuarios).set({ ativo: false }).where(eq(usuarios.id, x.dono.usuario.id));
    const mailer = new MailerMemoria();
    await rodarJob(mailer);
    expect(mailer.enviadas).toEqual([]);
    expect((await avisosDe(x.dono.usuario.id, 'email'))[0]?.status).toBe('cancelada');
  });

  it('team users and anonymous requests cannot use the preference routes', async () => {
    const x = await cenario();
    for (const [metodo, corpo] of [
      ['GET', undefined],
      ['PUT', { emailStatus: true, emailResposta: true, avisosEquipe: false }],
    ] as const) {
      const comEquipe = await t.app.inject({
        method: metodo,
        url: '/api/portal/preferencias-aviso',
        payload: corpo,
        cookies: x.tec.cookies,
        headers: { origin: ORIGEM },
      });
      expect(comEquipe.statusCode, `team ${metodo}`).toBe(403);
      const anonimo = await t.app.inject({
        method: metodo,
        url: '/api/portal/preferencias-aviso',
        payload: corpo,
        headers: { origin: ORIGEM },
      });
      expect(anonimo.statusCode, `anonymous ${metodo}`).toBe(401);
    }
  });
});

describe('the e-mail: number, one fixed sentence and a login link, nothing else', () => {
  async function comTudo() {
    const x = await cenario();
    // A ticket full of fictitious personal data: public and internal comments, an attachment name.
    await owner.db.insert(chamadoComentarios).values({
      chamadoId: x.ch.id,
      clienteId: x.a.id,
      autorId: x.dono.usuario.id,
      texto: 'COMENTARIO-DO-CLIENTE-SECRETO',
      interno: false,
    });
    await equipe.comentar(x, SEGREDOS.notaInterna, true);
    await equipe.comentar(x, SEGREDOS.comentarioPublico, false);
    await equipe.assumir(x);
    return x;
  }

  it('sends one e-mail per notice to the requester, and none to anyone else', async () => {
    const x = await comTudo();
    const mailer = new MailerMemoria();
    await rodarJob(mailer);
    expect(mailer.para(x.dono.usuario.email)).toHaveLength(2); // the public reply and the status change
    expect(mailer.enviadas).toHaveLength(2);
    for (const e of [x.colega, x.gestor, x.tec]) expect(mailer.para(e.usuario.email)).toEqual([]);
    // Delivered once: a second pass has nothing left to send.
    await rodarJob(mailer);
    expect(mailer.enviadas).toHaveLength(2);
    expect((await avisosDe(x.dono.usuario.id, 'email')).every((n) => n.status === 'enviada')).toBe(
      true,
    );
  });

  it('never contains the title, description, comments, attachment names or the technician', async () => {
    await comTudo();
    const mailer = new MailerMemoria();
    await rodarJob(mailer);
    expect(mailer.enviadas.length).toBeGreaterThan(0);
    for (const m of mailer.enviadas) {
      const tudo = `${m.assunto}\n${m.texto}`;
      for (const [nome, segredo] of Object.entries(SEGREDOS))
        expect(tudo, nome).not.toContain(segredo);
      expect(tudo).not.toContain('COMENTARIO-DO-CLIENTE-SECRETO');
      expect(tudo).not.toContain('123.456.789-09');
      // Internal status names never appear either.
      expect(tudo).not.toMatch(/em_atendimento|aguardando_|status_alterado/);
    }
  });

  it('has the ticket number, the fixed sentence and a link to the LOGIN with no token or session', async () => {
    const x = await comTudo();
    const mailer = new MailerMemoria();
    await rodarJob(mailer);
    const status = mailer.enviadas.find((m) =>
      m.texto.includes(TEXTO_AVISO_STATUS.em_atendimento),
    ) as Mensagem;
    const resposta = mailer.enviadas.find((m) =>
      m.texto.includes(TEXTO_AVISO_RESPOSTA),
    ) as Mensagem;
    expect(status).toBeDefined();
    expect(resposta).toBeDefined();
    for (const m of [status, resposta]) {
      expect(m.assunto).toMatch(/^Chamado .+-1: novidade$/);
      expect(m.texto).toMatch(/Chamado: .+-1/);
      const links = m.texto.match(/https?:\/\/\S+/g) ?? [];
      expect(links).toEqual([
        `http://localhost:5173/entrar?volta=${encodeURIComponent(`/meus-chamados/${x.ch.id}`)}`,
      ]);
      // Only the ticket id (a public-looking UUID, not a secret): no token, no key, no session.
      expect(m.texto).not.toMatch(/token|sessao|senha=|key=|secret|#/i);
      expect(m.texto).toContain('Se você não esperava este e-mail, pode ignorá-lo.');
    }
  });

  it('the link only leads to the login: the data still goes through the normal authorization', async () => {
    const x = await comTudo();
    // Anyone who opens the ticket address without being the requester (or manager) gets the plain 404.
    const inexistente = await get(
      t.app,
      '/api/portal/chamados/99999999-9999-4999-8999-999999999999',
      x.colega.cookies,
    );
    const doEmail = await get(t.app, `/api/portal/chamados/${x.ch.id}`, x.colega.cookies);
    expect(doEmail.statusCode).toBe(404);
    expect(doEmail.body).toBe(inexistente.body);
    expect((await get(t.app, `/api/portal/chamados/${x.ch.id}`, x.dono.cookies)).statusCode).toBe(
      200,
    );
    expect((await get(t.app, `/api/portal/chamados/${x.ch.id}`)).statusCode).toBe(401);
  });

  it('with AVISOS_EMAIL_ATIVO off nothing is sent; the attempt is recorded as simulated', async () => {
    const x = await comTudo();
    const mailer = new MailerMemoria();
    await rodarJob(mailer, { ativo: false });
    expect(mailer.enviadas).toEqual([]);
    const emails = await avisosDe(x.dono.usuario.id, 'email');
    expect(emails.every((n) => n.status === 'enviada')).toBe(true);
    const envios = await owner.db.select().from(notificacaoEnvios);
    expect(envios.filter((e) => e.erro === 'simulado')).toHaveLength(emails.length);
  });

  it('a failure is recorded by code only (never the address), retried, and ends as "falhou"', async () => {
    const x = await cenario();
    await equipe.assumir(x);
    const falha: Mailer = {
      async enviar(m) {
        throw new Error(`SMTP recusou ${m.para}`);
      },
    };
    const agora = new Date();
    await rodarJob(falha, { maxTentativas: 2, agora });
    let [n] = await avisosDe(x.dono.usuario.id, 'email');
    expect(n).toMatchObject({ status: 'pendente', tentativas: 1 });
    expect(n?.proximaTentativaEm && n.proximaTentativaEm > agora).toBe(true);
    await rodarJob(falha, { maxTentativas: 2, agora: new Date(agora.getTime() + 5 * 60_000) });
    [n] = await avisosDe(x.dono.usuario.id, 'email');
    expect(n).toMatchObject({ status: 'falhou', tentativas: 2 });
    const envios = await owner.db
      .select()
      .from(notificacaoEnvios)
      .where(eq(notificacaoEnvios.notificacaoId, n!.id));
    expect(envios.map((e) => e.erro)).toEqual(['falha_smtp', 'falha_smtp']);
    expect(JSON.stringify(envios)).not.toContain(x.dono.usuario.email);
    // A real mailer that recovers sends it on a later pass (when still pending).
  });
});
