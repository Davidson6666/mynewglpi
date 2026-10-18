// Step 13: deleting a person's data (David, 2026-10-18). Never automatic: the team reviews each
// request. What may be deleted is deleted; what must be kept for a retention duty (tickets, comments,
// events, audit) is kept WITHOUT the person: name, e-mail and phone leave, the service record stays.
// The account is deactivated at the approval, with the deactivation e-mail of step 12. The history
// tables are never touched. (The list of what is deleted and what is anonymized, and why, is in
// docs/retencao.md; the retention deadlines still depend on legal confirmation.)
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { executarTarefas } from '../src/chamados/tarefas.js';
import { TelegramFalso } from '../src/chamados/telegram.js';
import { MailerMemoria } from '../src/email/email.js';
import {
  auditoria,
  chamadoComentarios,
  chamadoEventos,
  chamados,
  convites,
  perfis,
  preferenciasAviso,
  redefinicoesSenha,
  sessoesLogin,
  solicitacoesLgpd,
  tentativasLogin,
  usuarioCliente,
  usuarioClienteUnidades,
  usuarios,
} from '../src/db/schema.js';
import { criarAppTeste, get, post, usuarioLogado, type AppTeste } from './helpers/app.js';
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

const NOME = 'Marina Titular Souza';
const FONE = '(11) 98888-7777';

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
  const admin = await usuarioLogado(t.app, { perfis: ['admin'] });
  const tecnico = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] });
  await owner.db.update(usuarios).set({ nome: NOME }).where(eq(usuarios.id, titular.usuario.id));
  await owner.db
    .update(usuarios)
    .set({ nome: 'Carlos Colega Lima' })
    .where(eq(usuarios.id, colega.usuario.id));

  const t1 = await criarChamado(a, {
    solicitanteId: titular.usuario.id,
    solicitanteNome: NOME,
    titulo: 'Servidor sem acesso',
    descricao: 'O servidor da sala 2 não responde desde ontem.',
    contatoRetorno: FONE,
  });
  const c1 = await criarChamado(a, {
    solicitanteId: colega.usuario.id,
    solicitanteNome: 'Carlos Colega Lima',
    titulo: 'Impressora parada',
    contatoRetorno: '(11) 93333-4444',
  });
  await owner.db.insert(chamadoComentarios).values({
    chamadoId: t1.id,
    clienteId: a.id,
    autorId: titular.usuario.id,
    texto: 'Já reiniciei e continua igual.',
    interno: false,
  });
  await owner.db.insert(chamadoEventos).values({
    chamadoId: t1.id,
    clienteId: a.id,
    tipo: 'comentario',
    autorId: titular.usuario.id,
    dados: { interno: false },
  });
  await owner.db.insert(auditoria).values({
    usuarioId: titular.usuario.id,
    acao: 'chamado_aberto',
    ip: '203.0.113.50',
    clienteId: a.id,
    entidade: 'chamados',
    entidadeId: t1.id,
  });
  // Things that are the person's and may go.
  await owner.db.insert(preferenciasAviso).values({ usuarioId: titular.usuario.id });
  await owner.db
    .insert(tentativasLogin)
    .values({ email: titular.usuario.email, ip: '203.0.113.50' });
  await owner.db.insert(redefinicoesSenha).values({
    usuarioId: titular.usuario.id,
    tokenHash: 'hash-' + titular.usuario.id,
    expiraEm: new Date(Date.now() + 3_600_000),
  });
  const [perfilCliente] = await owner.db.select().from(perfis).where(eq(perfis.codigo, 'cliente'));
  await owner.db.insert(convites).values({
    email: titular.usuario.email,
    clienteId: a.id,
    perfilId: perfilCliente!.id,
    criadoPorId: gestorCliente.usuario.id,
    tokenHash: 'convite-' + titular.usuario.id,
    expiraEm: new Date(Date.now() + 86_400_000),
    usadoEm: new Date(),
  });
  await post(t.app, '/api/portal/whatsapp/aceitar', {}, titular.cookies);
  t.mailer.enviadas.length = 0;
  return { a, b, titular, colega, gestorCliente, admin, tecnico, t1, c1 };
}
type Cen = Awaited<ReturnType<typeof cenario>>;

async function exclusaoEmAnalise(x: Cen): Promise<string> {
  const id = (await post(t.app, '/api/portal/lgpd', { tipo: 'exclusao' }, x.titular.cookies)).json()
    .id as string;
  expect((await post(t.app, `/api/lgpd/${id}/analisar`, {}, x.admin.cookies)).statusCode).toBe(204);
  return id;
}
const executar = (x: Cen, id: string) =>
  post(t.app, `/api/lgpd/${id}/executar-exclusao`, { confirmar: true }, x.admin.cookies);
const linhaDe = async (id: string) =>
  (await owner.db.select().from(usuarios).where(eq(usuarios.id, id)))[0]!;

describe('deletion is never automatic', () => {
  it('asking for it changes nothing in the account; neither does the job; only the team approval does', async () => {
    const x = await cenario();
    const antes = await linhaDe(x.titular.usuario.id);
    const id = await exclusaoEmAnalise(x);
    await executarTarefas(
      {
        db: sistema.db,
        telegram: new TelegramFalso(),
        appUrl: 'http://localhost:5173',
        maxTentativas: 5,
        mailer: new MailerMemoria(),
      },
      new Date(Date.now() + 40 * 86_400_000),
    );
    expect(await linhaDe(x.titular.usuario.id)).toEqual(antes);
    expect(t.mailer.enviadas).toEqual([]);
    expect((await get(t.app, '/api/auth/sessao', x.titular.cookies)).statusCode).toBe(200);
    expect((await executar(x, id)).statusCode).toBe(204);
    expect((await linhaDe(x.titular.usuario.id)).ativo).toBe(false);
  });

  it('only a request "Em análise" of the kind "exclusão", by the people who may handle it', async () => {
    const x = await cenario();
    const id = (
      await post(t.app, '/api/portal/lgpd', { tipo: 'exclusao' }, x.titular.cookies)
    ).json().id as string;
    // Not analysed yet.
    expect((await executar(x, id)).statusCode).toBe(409);
    await post(t.app, `/api/lgpd/${id}/analisar`, {}, x.admin.cookies);
    // A technician and the customer cannot.
    expect(
      (
        await post(
          t.app,
          `/api/lgpd/${id}/executar-exclusao`,
          { confirmar: true },
          x.tecnico.cookies,
        )
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await post(
          t.app,
          `/api/lgpd/${id}/executar-exclusao`,
          { confirmar: true },
          x.gestorCliente.cookies,
        )
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await post(
          t.app,
          `/api/lgpd/${id}/executar-exclusao`,
          { confirmar: true },
          x.titular.cookies,
        )
      ).statusCode,
    ).toBe(404);
    expect((await linhaDe(x.titular.usuario.id)).nome).toBe(NOME);
    expect((await executar(x, id)).statusCode).toBe(204);
    // Once done, it cannot be done again.
    expect((await executar(x, id)).statusCode).toBe(409);
  });

  it('refuses an account shared with another customer (it would anonymize that customer too) and changes nothing', async () => {
    const x = await cenario();
    await owner.db
      .insert(usuarioCliente)
      .values({ usuarioId: x.titular.usuario.id, clienteId: x.b.id });
    const id = await exclusaoEmAnalise(x);
    const r = await executar(x, id);
    expect(r.statusCode).toBe(409);
    expect(r.json().mensagem ?? r.body).toContain('mais de um cliente');
    expect(await linhaDe(x.titular.usuario.id)).toMatchObject({ nome: NOME, ativo: true });
    expect(
      (await owner.db.select().from(solicitacoesLgpd).where(eq(solicitacoesLgpd.id, id)))[0]
        ?.status,
    ).toBe('em_andamento');
  });
});

describe('what happens at the approval', () => {
  it('deactivates the account at once, ends the sessions and anonymizes the identity', async () => {
    const x = await cenario();
    const emailAntigo = x.titular.usuario.email;
    const id = await exclusaoEmAnalise(x);
    expect((await executar(x, id)).statusCode).toBe(204);
    const u = await linhaDe(x.titular.usuario.id);
    expect(u).toMatchObject({
      nome: 'Usuário removido',
      ativo: false,
      mfaAtivo: false,
      mfaSegredo: null,
      senhaHash: '!anonimizado',
      consentimentoWhatsappEm: null,
      consentimentoWhatsappRetiradoEm: null,
    });
    expect(u.email).toBe(`removido-${x.titular.usuario.id}@anonimizado.invalid`);
    expect(JSON.stringify(u)).not.toContain(emailAntigo);
    expect(JSON.stringify(u)).not.toContain('Marina');
    // The old session stops working immediately; the old and new addresses cannot log in.
    expect((await get(t.app, '/api/auth/sessao', x.titular.cookies)).statusCode).toBe(401);
    for (const email of [emailAntigo, u.email]) {
      const login = await post(t.app, '/api/auth/login', {
        email,
        senha: 'qualquer-senha-forte-123',
      });
      expect(login.statusCode, email).toBeGreaterThanOrEqual(400);
    }
    const sessoes = await owner.db
      .select()
      .from(sessoesLogin)
      .where(eq(sessoesLogin.usuarioId, x.titular.usuario.id));
    expect(sessoes.length).toBeGreaterThan(0);
    expect(sessoes.every((s) => s.revogadaEm !== null)).toBe(true);
  });

  it('sends the deactivation notice to the old address, once, with no ticket data', async () => {
    const x = await cenario();
    const emailAntigo = x.titular.usuario.email;
    const id = await exclusaoEmAnalise(x);
    await executar(x, id);
    expect(t.mailer.enviadas).toHaveLength(1);
    const m = t.mailer.enviadas[0]!;
    expect(m.para).toBe(emailAntigo);
    expect(m.assunto).toBe('Sua conta foi desativada');
    const tudo = `${m.assunto}\n${m.texto}`;
    for (const proibido of [
      'Servidor sem acesso',
      'sala 2',
      NOME,
      FONE,
      'Hospital A',
      'exclus',
      'LGPD',
    ]) {
      expect(tudo, proibido).not.toContain(proibido);
    }
  });

  it('keeps the tickets for the service record, with no name, e-mail or phone of the person', async () => {
    const x = await cenario();
    const emailAntigo = x.titular.usuario.email;
    const antes = (await owner.db.select().from(chamados).where(eq(chamados.id, x.t1.id)))[0]!;
    const id = await exclusaoEmAnalise(x);
    await executar(x, id);
    const depois = (await owner.db.select().from(chamados).where(eq(chamados.id, x.t1.id)))[0]!;
    // The service record is the same...
    expect(depois).toMatchObject({
      titulo: antes.titulo,
      descricao: antes.descricao,
      status: antes.status,
      numero: antes.numero,
      abertoEm: antes.abertoEm,
      solicitanteId: antes.solicitanteId,
    });
    // ...and the personal fields are gone.
    expect(depois.solicitanteNome).toBe('Usuário removido');
    expect(depois.contatoRetorno).toBeNull();
    const todosDaPessoa = await owner.db
      .select()
      .from(chamados)
      .where(eq(chamados.solicitanteId, x.titular.usuario.id));
    const texto = JSON.stringify(todosDaPessoa);
    for (const pessoal of [
      NOME,
      'Marina',
      'Souza',
      FONE,
      '98888-7777',
      emailAntigo,
      emailAntigo.split('@')[0]!,
    ]) {
      expect(texto, pessoal).not.toContain(pessoal);
    }
  });

  it('the audit and the history tables stay intact: nothing is changed, only new records are added', async () => {
    const x = await cenario();
    const id = await exclusaoEmAnalise(x);
    const audAntes = await owner.db.select().from(auditoria);
    const comAntes = await owner.db.select().from(chamadoComentarios);
    const evAntes = await owner.db.select().from(chamadoEventos);
    await executar(x, id);
    const audDepois = await owner.db.select().from(auditoria);
    // Every earlier audit record is still there, byte for byte (IP included: retained by duty).
    const porId = new Map(audDepois.map((a) => [a.id, JSON.stringify(a)]));
    for (const a of audAntes) expect(porId.get(a.id), a.acao).toBe(JSON.stringify(a));
    const novas = audDepois.filter((a) => !audAntes.some((b) => b.id === a.id));
    expect(novas.map((a) => a.acao).sort()).toEqual([
      'lgpd_exclusao_executada',
      'solicitacao_lgpd_atualizada',
    ]);
    expect(JSON.stringify(novas)).not.toMatch(/Marina|Souza|@teste\.local/);
    expect(JSON.stringify(await owner.db.select().from(chamadoComentarios))).toBe(
      JSON.stringify(comAntes),
    );
    expect(JSON.stringify(await owner.db.select().from(chamadoEventos))).toBe(
      JSON.stringify(evAntes),
    );
    // The author of the comment is now an anonymous account, so the comment no longer identifies anyone.
    expect((await linhaDe(x.titular.usuario.id)).nome).toBe('Usuário removido');
  });

  it('deletes what is only the person’s: preferences, reset tokens, unit releases, invitations, failed logins', async () => {
    const x = await cenario();
    const emailAntigo = x.titular.usuario.email;
    const id = await exclusaoEmAnalise(x);
    await executar(x, id);
    const U = x.titular.usuario.id;
    expect(
      await owner.db.select().from(preferenciasAviso).where(eq(preferenciasAviso.usuarioId, U)),
    ).toEqual([]);
    expect(
      await owner.db.select().from(redefinicoesSenha).where(eq(redefinicoesSenha.usuarioId, U)),
    ).toEqual([]);
    expect(
      await owner.db
        .select()
        .from(usuarioClienteUnidades)
        .where(eq(usuarioClienteUnidades.usuarioId, U)),
    ).toEqual([]);
    expect((await owner.db.select().from(convites)).filter((c) => c.email === emailAntigo)).toEqual(
      [],
    );
    expect(
      (await owner.db.select().from(tentativasLogin)).filter((c) => c.email === emailAntigo),
    ).toEqual([]);
    // The link to the customer stays (the tickets point to it); it holds no personal data.
    expect(
      await owner.db.select().from(usuarioCliente).where(eq(usuarioCliente.usuarioId, U)),
    ).toHaveLength(1);
    // Notices that only point to a ticket number are kept (nothing personal in them).
  });

  it('colleagues and the other users are not touched at all', async () => {
    const x = await cenario();
    const colegaAntes = JSON.stringify(await linhaDe(x.colega.usuario.id));
    const gestorAntes = JSON.stringify(await linhaDe(x.gestorCliente.usuario.id));
    const c1Antes = JSON.stringify(
      (await owner.db.select().from(chamados).where(eq(chamados.id, x.c1.id)))[0],
    );
    const id = await exclusaoEmAnalise(x);
    await executar(x, id);
    expect(JSON.stringify(await linhaDe(x.colega.usuario.id))).toBe(colegaAntes);
    expect(JSON.stringify(await linhaDe(x.gestorCliente.usuario.id))).toBe(gestorAntes);
    expect(
      JSON.stringify((await owner.db.select().from(chamados).where(eq(chamados.id, x.c1.id)))[0]),
    ).toBe(c1Antes);
    expect((await get(t.app, '/api/auth/sessao', x.colega.cookies)).statusCode).toBe(200);
  });

  it('closes the request as concluded, with a note of what was done and what was kept', async () => {
    const x = await cenario();
    const id = await exclusaoEmAnalise(x);
    await executar(x, id);
    const [s] = await owner.db.select().from(solicitacoesLgpd).where(eq(solicitacoesLgpd.id, id));
    expect(s).toMatchObject({ status: 'concluida' });
    expect(s!.concluidaEm).not.toBeNull();
    expect(s!.observacoesInternas).toContain('1 chamado(s) mantido(s)');
    expect(s!.observacoesInternas).toContain('retenção');
    expect(s!.observacoesInternas).not.toContain(NOME);
    const equipe = (await get(t.app, '/api/lgpd', x.admin.cookies)).json();
    expect(equipe[0]).toMatchObject({ status: 'concluida', statusTexto: 'Concluído' });
  });
});
