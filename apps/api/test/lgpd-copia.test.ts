// Step 13: the copy of a person's data (David, 2026-10-18). ONLY the personal data of whoever asked:
// name, e-mail, phone given on tickets, the tickets they opened, the comments they wrote, the
// WhatsApp consent dates and the access records of their own account. Never internal data of the
// store, machines, IPs, AnyDesk IDs, internal comments, or anything about colleagues or other
// customers. Made by the team, delivered through an authenticated route with no-store, gone after
// 7 days.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { executarTarefas } from '../src/chamados/tarefas.js';
import { TelegramFalso } from '../src/chamados/telegram.js';
import { MailerMemoria } from '../src/email/email.js';
import {
  auditoria,
  chamadoComentarios,
  chamados,
  solicitacoesLgpd,
  usuarios,
} from '../src/db/schema.js';
import { criarAppTeste, get, post, usuarioLogado, type AppTeste } from './helpers/app.js';
import {
  criarChamado,
  criarCliente,
  criarMaquina,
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
const IP_DO_TITULAR = '203.0.113.77';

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
  const tecnico = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] });
  const admin = await usuarioLogado(t.app, { perfis: ['admin'] });
  for (const [u, nome] of [
    [titular, 'Marina Titular Souza'],
    [colega, 'Carlos Colega Lima'],
    [gestorCliente, 'Gabriela Gestora Reis'],
    [donoB, 'Beatriz Outra Empresa'],
    [tecnico, 'Tecnico Reservado Nome'],
  ] as const) {
    await owner.db.update(usuarios).set({ nome }).where(eq(usuarios.id, u.usuario.id));
  }
  const maquina = await criarMaquina(a, {
    nome: 'MAQUINA-INTERNA-77',
    anydeskId: '987654321',
    ipInterno: '10.77.77.77',
    serial: 'SERIAL-INTERNO-ZZ',
  });
  const t1 = await criarChamado(a, {
    solicitanteId: titular.usuario.id,
    titulo: 'T-TITULO-UM',
    descricao: 'T-DESCRICAO-UM',
    contatoRetorno: '(11) 91111-2222',
    maquinaId: maquina.id,
  });
  const t2 = await criarChamado(a, {
    solicitanteId: titular.usuario.id,
    titulo: 'T-TITULO-DOIS',
    descricao: 'T-DESCRICAO-DOIS',
  });
  const c1 = await criarChamado(a, {
    solicitanteId: colega.usuario.id,
    titulo: 'C-TITULO-SECRETO-DO-COLEGA',
    descricao: 'C-DESCRICAO-SECRETA-DO-COLEGA',
    contatoRetorno: '(11) 93333-4444',
  });
  const b1 = await criarChamado(b, {
    solicitanteId: donoB.usuario.id,
    titulo: 'B-TITULO-SECRETO-OUTRA-EMPRESA',
    descricao: 'B-DESCRICAO-SECRETA',
  });
  const comentario = (
    chamadoId: string,
    clienteId: string,
    autorId: string,
    texto: string,
    interno = false,
  ) =>
    owner.db.insert(chamadoComentarios).values({ chamadoId, clienteId, autorId, texto, interno });
  await comentario(t1.id, a.id, titular.usuario.id, 'T-COMENTARIO-PUBLICO-DO-TITULAR');
  await comentario(
    t1.id,
    a.id,
    tecnico.usuario.id,
    'EQUIPE-RESPOSTA-PUBLICA-NO-CHAMADO-DO-TITULAR',
  );
  await comentario(t1.id, a.id, tecnico.usuario.id, 'NOTA-INTERNA-SECRETA-DA-EQUIPE', true);
  await comentario(c1.id, a.id, gestorCliente.usuario.id, 'G-COMENTARIO-NO-CHAMADO-DO-COLEGA');
  await comentario(c1.id, a.id, colega.usuario.id, 'C-COMENTARIO-DO-COLEGA-SECRETO');
  // The person's access records, with an IP that must not travel; and records that are not "theirs".
  await owner.db.insert(auditoria).values([
    { usuarioId: titular.usuario.id, acao: 'login_sucesso', ip: IP_DO_TITULAR, clienteId: a.id },
    { usuarioId: titular.usuario.id, acao: 'chamado_aberto', ip: IP_DO_TITULAR, clienteId: a.id },
    { usuarioId: titular.usuario.id, acao: 'acesso_negado', ip: IP_DO_TITULAR, clienteId: a.id },
    { usuarioId: colega.usuario.id, acao: 'login_sucesso', ip: '198.51.100.9', clienteId: a.id },
  ]);
  await post(t.app, '/api/portal/whatsapp/aceitar', {}, titular.cookies);
  return { a, b, titular, colega, gestorCliente, donoB, tecnico, admin, maquina, t1, t2, c1, b1 };
}
type Cen = Awaited<ReturnType<typeof cenario>>;

/** Request a copy as `quem` and have the team generate it. Returns the request id. */
async function copiaGerada(x: Cen, quem: { cookies: Record<string, string> }): Promise<string> {
  const id = (await post(t.app, '/api/portal/lgpd', { tipo: 'copia' }, quem.cookies)).json()
    .id as string;
  expect((await post(t.app, `/api/lgpd/${id}/analisar`, {}, x.admin.cookies)).statusCode).toBe(204);
  const r = await post(t.app, `/api/lgpd/${id}/gerar-copia`, {}, x.admin.cookies);
  expect(r.statusCode).toBe(200);
  return id;
}
const baixar = (quem: { cookies: Record<string, string> } | undefined, id: string, app = t.app) =>
  get(app, `/api/portal/lgpd/${id}/copia`, quem?.cookies);

/** Every key name used anywhere in a JSON value. */
function chaves(v: unknown, saida = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => chaves(x, saida));
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      saida.add(k);
      chaves(x, saida);
    }
  }
  return saida;
}

describe('what the copy holds', () => {
  it("has exactly the person's data: name, e-mail, phone, tickets opened, comments written, consent, own access records", async () => {
    const x = await cenario();
    const id = await copiaGerada(x, x.titular);
    const r = await baixar(x.titular, id);
    expect(r.statusCode).toBe(200);
    const copia = r.json();
    expect(Object.keys(copia).sort()).toEqual([
      'aceite_whatsapp',
      'chamados_abertos',
      'comentarios_escritos',
      'gerado_em',
      'registros_de_acesso_da_conta',
      'telefones_informados',
      'titular',
    ]);
    expect(copia.titular).toMatchObject({
      nome: 'Marina Titular Souza',
      email: x.titular.usuario.email,
    });
    expect(copia.telefones_informados).toEqual(['(11) 91111-2222']);
    expect(copia.chamados_abertos.map((c: { titulo: string }) => c.titulo).sort()).toEqual([
      'T-TITULO-DOIS',
      'T-TITULO-UM',
    ]);
    expect(
      copia.chamados_abertos.find((c: { titulo: string }) => c.titulo === 'T-TITULO-UM'),
    ).toMatchObject({
      descricao: 'T-DESCRICAO-UM',
      contato_para_retorno: '(11) 91111-2222',
      situacao: 'Recebido, aguardando atendimento',
    });
    expect(copia.comentarios_escritos.map((c: { texto: string }) => c.texto)).toEqual([
      'T-COMENTARIO-PUBLICO-DO-TITULAR',
    ]);
    expect(copia.aceite_whatsapp.aceito_em).not.toBeNull();
    const acoes = copia.registros_de_acesso_da_conta.map((a: { acao: string }) => a.acao);
    expect(acoes).toEqual(
      expect.arrayContaining(['login_sucesso', 'chamado_aberto', 'consentimento_whatsapp_dado']),
    );
    // The access records say when and what: nothing else.
    for (const reg of copia.registros_de_acesso_da_conta)
      expect(Object.keys(reg).sort()).toEqual(['acao', 'quando']);
  });

  it('never holds machines, IPs, AnyDesk, internal data, internal or team comments', async () => {
    const x = await cenario();
    // Even an internal note written under the person's own name (the database does not let a customer
    // do this, but the copy must not depend on it).
    await owner.db.insert(chamadoComentarios).values({
      chamadoId: x.t1.id,
      clienteId: x.a.id,
      autorId: x.titular.usuario.id,
      texto: 'INTERNO-ESCRITO-NO-NOME-DO-TITULAR',
      interno: true,
    });
    const id = await copiaGerada(x, x.titular);
    const corpo = (await baixar(x.titular, id)).body;
    for (const proibido of [
      'MAQUINA-INTERNA',
      '987654321',
      '10.77.77.77',
      'SERIAL-INTERNO',
      IP_DO_TITULAR,
      '127.0.0.1',
      '::1',
      'NOTA-INTERNA-SECRETA',
      'INTERNO-ESCRITO-NO-NOME-DO-TITULAR',
      'EQUIPE-RESPOSTA-PUBLICA',
      'Tecnico Reservado',
      'acesso_negado',
      'login_falha',
    ]) {
      expect(corpo, proibido).not.toContain(proibido);
    }
    const nomes = [...chaves(JSON.parse(corpo))];
    expect(
      nomes.filter((k) =>
        /(^|_)ip($|_)|anydesk|maquina|interno|responsavel|cliente_id|usuario_id|urgencia_confirmada|sla|prazo/i.test(
          k,
        ),
      ),
    ).toEqual([]);
  });

  it("holds nothing of another user, of another customer, and not even the colleague's ticket text", async () => {
    const x = await cenario();
    const id = await copiaGerada(x, x.titular);
    const corpo = (await baixar(x.titular, id)).body;
    for (const proibido of [
      'Carlos Colega Lima',
      x.colega.usuario.email,
      'C-TITULO-SECRETO',
      'C-DESCRICAO-SECRETA',
      '(11) 93333-4444',
      'C-COMENTARIO-DO-COLEGA',
      'G-COMENTARIO',
      'Gabriela Gestora',
      x.gestorCliente.usuario.email,
      'Beatriz Outra Empresa',
      x.donoB.usuario.email,
      'B-TITULO-SECRETO',
      'B-DESCRICAO-SECRETA',
      'Hospital A',
      'Advocacia B',
      x.colega.usuario.id,
      x.donoB.usuario.id,
      x.a.id,
      x.b.id,
      '198.51.100.9',
    ]) {
      expect(corpo, proibido).not.toContain(proibido);
    }
  });

  it("a customer manager's copy lists the comments they wrote on a colleague's ticket, with only its number", async () => {
    const x = await cenario();
    const id = await copiaGerada(x, x.gestorCliente);
    const copia = (await baixar(x.gestorCliente, id)).json();
    expect(copia.comentarios_escritos.map((c: { texto: string }) => c.texto)).toEqual([
      'G-COMENTARIO-NO-CHAMADO-DO-COLEGA',
    ]);
    expect(copia.comentarios_escritos[0].chamado).toMatch(/-/);
    expect(copia.chamados_abertos).toEqual([]);
    const corpo = JSON.stringify(copia);
    for (const proibido of [
      'C-TITULO-SECRETO',
      'C-DESCRICAO-SECRETA',
      'C-COMENTARIO-DO-COLEGA',
      'Carlos Colega',
      '(11) 93333-4444',
      'Marina Titular',
      'T-TITULO',
    ]) {
      expect(corpo, proibido).not.toContain(proibido);
    }
  });

  it('the copies of two people never overlap in anything personal', async () => {
    const x = await cenario();
    const idT = await copiaGerada(x, x.titular);
    const idC = await copiaGerada(x, x.colega);
    const t1 = (await baixar(x.titular, idT)).body;
    const c1 = (await baixar(x.colega, idC)).body;
    expect(t1).not.toContain('Carlos Colega');
    expect(c1).not.toContain('Marina Titular');
    expect(c1).not.toContain('T-TITULO');
    expect(t1).not.toContain('C-TITULO');
    expect(c1).toContain('C-TITULO-SECRETO-DO-COLEGA');
  });
});

describe('delivery: authenticated, never cached, only to the person, only for 7 days', () => {
  it('serves a JSON attachment with no-store, private and nosniff, and audits the download', async () => {
    const x = await cenario();
    const id = await copiaGerada(x, x.titular);
    const r = await baixar(x.titular, id);
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store, private');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-disposition']).toMatch(
      /^attachment; filename="meus-dados-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect(r.headers['content-type']).toContain('application/json');
    const baixadas = (await owner.db.select().from(auditoria)).filter(
      (a) => a.acao === 'lgpd_copia_baixada',
    );
    expect(baixadas.map((a) => a.usuarioId)).toEqual([x.titular.usuario.id]);
  });

  it('is available for 7 days from generation, shown to the person with the date', async () => {
    const x = await cenario();
    const id = await copiaGerada(x, x.titular);
    const [linha] = await owner.db
      .select()
      .from(solicitacoesLgpd)
      .where(eq(solicitacoesLgpd.id, id));
    expect(linha!.copiaExpiraEm!.getTime() - linha!.copiaGeradaEm!.getTime()).toBe(7 * DIA);
    const lista = (await get(t.app, '/api/portal/lgpd', x.titular.cookies)).json();
    expect(lista.solicitacoes[0]).toMatchObject({ status: 'concluida', statusTexto: 'Concluído' });
    expect(lista.solicitacoes[0].copia).toMatchObject({ disponivel: true, expirou: false });
    expect(lista.solicitacoes[0].copia.expiraEm).toBe(linha!.copiaExpiraEm!.toISOString());
  });

  it('only the person it is about: colleague, customer manager, other customer, team and anonymous get the same 404 or refusal', async () => {
    const x = await cenario();
    const id = await copiaGerada(x, x.titular);
    const inexistente = await baixar(x.titular, '99999999-9999-4999-8999-999999999999');
    expect(inexistente.statusCode).toBe(404);
    for (const quem of [x.colega, x.gestorCliente, x.donoB]) {
      const r = await baixar(quem, id);
      expect(r.statusCode).toBe(404);
      expect(r.body).toBe(inexistente.body);
    }
    expect((await baixar(x.admin, id)).statusCode).toBe(403);
    expect((await baixar(undefined, id)).statusCode).toBe(401);
  });

  it('after 7 days the route answers like an unknown copy', async () => {
    const x = await cenario();
    const id = await copiaGerada(x, x.titular);
    const depois = await criarAppTeste({ agora: () => new Date(Date.now() + 7 * DIA + 60_000) });
    const antes = await criarAppTeste({ agora: () => new Date(Date.now() + 7 * DIA - 60_000) });
    try {
      expect((await baixar(x.titular, id, antes.app)).statusCode).toBe(200);
      const r = await baixar(x.titular, id, depois.app);
      expect(r.statusCode).toBe(404);
      const lista = (await get(depois.app, '/api/portal/lgpd', x.titular.cookies)).json();
      expect(lista.solicitacoes[0].copia).toMatchObject({ disponivel: false, expirou: true });
    } finally {
      await depois.app.close();
      await antes.app.close();
    }
  });

  it('the job deletes the file after it expires (audited), and the request stays as a record', async () => {
    const x = await cenario();
    const id = await copiaGerada(x, x.titular);
    // Backdate the expiry the way only the owner can (the application cannot touch the copy).
    await owner.db.execute(
      sql`alter table solicitacoes_lgpd disable trigger solicitacoes_lgpd_atualizar`,
    );
    await owner.db
      .update(solicitacoesLgpd)
      .set({ copiaExpiraEm: new Date(Date.now() - 1000) })
      .where(eq(solicitacoesLgpd.id, id));
    await owner.db.execute(
      sql`alter table solicitacoes_lgpd enable trigger solicitacoes_lgpd_atualizar`,
    );

    await executarTarefas(
      {
        db: sistema.db,
        telegram: new TelegramFalso(),
        appUrl: 'http://localhost:5173',
        maxTentativas: 5,
        mailer: new MailerMemoria(),
      },
      new Date(),
    );
    const [linha] = await owner.db
      .select()
      .from(solicitacoesLgpd)
      .where(eq(solicitacoesLgpd.id, id));
    expect(linha!.copiaConteudo).toBeNull();
    expect(linha).toMatchObject({ status: 'concluida' });
    expect(linha!.copiaGeradaEm).not.toBeNull();
    expect((await baixar(x.titular, id)).statusCode).toBe(404);
    const apagadas = (await owner.db.select().from(auditoria)).filter(
      (a) => a.acao === 'lgpd_copia_apagada',
    );
    expect(apagadas).toHaveLength(1);
    // A second pass has nothing left to delete.
    await executarTarefas(
      {
        db: sistema.db,
        telegram: new TelegramFalso(),
        appUrl: 'http://localhost:5173',
        maxTentativas: 5,
        mailer: new MailerMemoria(),
      },
      new Date(),
    );
    expect(
      (await owner.db.select().from(auditoria)).filter((a) => a.acao === 'lgpd_copia_apagada'),
    ).toHaveLength(1);
  });

  it('a copy that has not expired is NOT deleted by the job', async () => {
    const x = await cenario();
    const id = await copiaGerada(x, x.titular);
    await executarTarefas(
      {
        db: sistema.db,
        telegram: new TelegramFalso(),
        appUrl: 'http://localhost:5173',
        maxTentativas: 5,
        mailer: new MailerMemoria(),
      },
      new Date(),
    );
    const [linha] = await owner.db
      .select()
      .from(solicitacoesLgpd)
      .where(eq(solicitacoesLgpd.id, id));
    expect(linha!.copiaConteudo).not.toBeNull();
  });

  it('the application role cannot wipe, rewrite or fake a copy, and a finished request never changes', async () => {
    const x = await cenario();
    const id = await copiaGerada(x, x.titular);
    const { comoApp, erroDoBanco } = await import('./helpers/db.js');
    const msg = await erroDoBanco(
      comoApp(x.admin.usuario.id, (tx) =>
        tx
          .update(solicitacoesLgpd)
          .set({ observacoesInternas: 'mexendo' })
          .where(eq(solicitacoesLgpd.id, id)),
      ),
    );
    expect(msg).toContain('solicitacao_concluida');
    expect((await post(t.app, `/api/lgpd/${id}/gerar-copia`, {}, x.admin.cookies)).statusCode).toBe(
      409,
    );
    expect((await post(t.app, `/api/lgpd/${id}/analisar`, {}, x.admin.cookies)).statusCode).toBe(
      409,
    );
  });
});

describe('the copy is not made for the wrong kind of request or by the wrong people', () => {
  it('a technician cannot generate it', async () => {
    const x = await cenario();
    const id = (await post(t.app, '/api/portal/lgpd', { tipo: 'copia' }, x.titular.cookies)).json()
      .id as string;
    await post(t.app, `/api/lgpd/${id}/analisar`, {}, x.admin.cookies);
    expect(
      (await post(t.app, `/api/lgpd/${id}/gerar-copia`, {}, x.tecnico.cookies)).statusCode,
    ).toBe(403);
    const [linha] = await owner.db
      .select()
      .from(solicitacoesLgpd)
      .where(eq(solicitacoesLgpd.id, id));
    expect(linha!.copiaConteudo).toBeNull();
  });

  it('the data of the tickets is never changed by making the copy', async () => {
    const x = await cenario();
    const antes = JSON.stringify(await owner.db.select().from(chamados).orderBy(chamados.id));
    await copiaGerada(x, x.titular);
    expect(JSON.stringify(await owner.db.select().from(chamados).orderBy(chamados.id))).toBe(antes);
  });
});
