// Customer actions on a ticket (docs/etapa-4.md, step 9): comment, confirm the solution and
// "O problema continua". Authorization (who can act, 404 for the rest) is in
// portal-acoes.isolamento.test.ts; here are the rules of each action.
import { instanteLocal } from '@glpi/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { executarTarefas } from '../src/chamados/tarefas.js';
import { TelegramFalso } from '../src/chamados/telegram.js';
import {
  auditoria,
  chamadoComentarios,
  chamadoEventos,
  chamados,
  notificacoes,
  usuarios,
} from '../src/db/schema.js';
import { criarAppTeste, get, post, usuarioLogado, type AppTeste } from './helpers/app.js';
import {
  comoApp,
  criarChamado,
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

const DIA = 86_400_000;

async function cenario() {
  const c = await criarCliente('Hospital A');
  const na1 = [{ clienteId: c.id, unidadeId: c.unidadeId }];
  const dono = await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [c.id], unidades: na1 });
  const gestor = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [c.id],
    unidades: na1,
    gestorCliente: true,
  });
  const tec = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [c.id] });
  await owner.db
    .update(usuarios)
    .set({ nome: 'Carlos Silva' })
    .where(eq(usuarios.id, tec.usuario.id));
  return { c, dono, gestor, tec };
}

type Cen = Awaited<ReturnType<typeof cenario>>;

/** A ticket of `dono`, taken to `resolvido` (or `fechado`) the way the team does it. */
async function chamado(
  x: Cen,
  estado: 'aberto' | 'em_atendimento' | 'resolvido' | 'fechado',
  opcoes: { semTecnico?: boolean; fechadoHa?: number; prazoConfirmacao?: Date } = {},
) {
  const ch = await criarChamado(x.c, {
    solicitanteId: x.dono.usuario.id,
    responsavelId: opcoes.semTecnico ? null : x.tec.usuario.id,
    titulo: 'Sem internet no financeiro',
  });
  const passos: Record<string, ('em_atendimento' | 'resolvido' | 'fechado')[]> = {
    aberto: [],
    em_atendimento: ['em_atendimento'],
    resolvido: ['em_atendimento', 'resolvido'],
    fechado: ['em_atendimento', 'resolvido', 'fechado'],
  };
  for (const status of passos[estado] ?? []) {
    await owner.db
      .update(chamados)
      .set(
        status === 'resolvido'
          ? {
              status,
              resumoSolucao: 'Cabo trocado',
              resolvidoEm: new Date(),
              prazoConfirmacao: opcoes.prazoConfirmacao ?? new Date(Date.now() + 3 * DIA),
            }
          : status === 'fechado'
            ? { status, fechadoEm: new Date(Date.now() - (opcoes.fechadoHa ?? 0)) }
            : { status },
      )
      .where(eq(chamados.id, ch.id));
  }
  return ch;
}

const linha = async (id: string) =>
  (await owner.db.select().from(chamados).where(eq(chamados.id, id)))[0]!;
const eventosDe = async (id: string) =>
  (await owner.db.select().from(chamadoEventos).where(eq(chamadoEventos.chamadoId, id))).map(
    (e) => e.tipo,
  );
const auditoriaDe = async (acao: string) =>
  (await owner.db.select().from(auditoria)).filter((a) => a.acao === acao);
const comentariosDe = async (id: string) =>
  owner.db.select().from(chamadoComentarios).where(eq(chamadoComentarios.chamadoId, id));

/** No step 9 event may reach the team group (docs/etapa-4.md). Checked in the queue and at delivery. */
async function nadaNoTelegram() {
  const fila = (await owner.db.select().from(notificacoes)).filter((n) => n.canal === 'telegram');
  expect(fila).toEqual([]);
  const telegram = new TelegramFalso();
  await executarTarefas(
    { db: sistema.db, telegram, appUrl: 'http://localhost:5173', maxTentativas: 5 },
    new Date(),
  );
  expect(telegram.mensagens).toEqual([]);
}

describe('confirm the solution', () => {
  it('closes the resolved ticket with a record (event and audit)', async () => {
    const x = await cenario();
    const ch = await chamado(x, 'resolvido');
    const r = await post(t.app, `/api/portal/chamados/${ch.id}/confirmar`, {}, x.dono.cookies);
    expect(r.statusCode).toBe(204);
    expect(await linha(ch.id)).toMatchObject({ status: 'fechado' });
    expect((await linha(ch.id)).fechadoEm).not.toBeNull();
    expect(await eventosDe(ch.id)).toContain('confirmado');
    const evento = (await owner.db.select().from(chamadoEventos)).find(
      (e) => e.tipo === 'confirmado',
    );
    expect(evento?.autorId).toBe(x.dono.usuario.id);
    expect((await auditoriaDe('chamado_confirmado'))[0]).toMatchObject({
      usuarioId: x.dono.usuario.id,
      entidadeId: ch.id,
    });
    const d = (await get(t.app, `/api/portal/chamados/${ch.id}`, x.dono.cookies)).json();
    expect(d.statusTexto).toBe('Encerrado');
    expect(d.acoes.confirmar).toBe(false);
    await nadaNoTelegram();
  });

  it('accepts the confirmation in the last minute of the deadline', async () => {
    const x = await cenario();
    const ch = await chamado(x, 'resolvido', { prazoConfirmacao: new Date(Date.now() + 20_000) });
    expect(
      (await post(t.app, `/api/portal/chamados/${ch.id}/confirmar`, {}, x.dono.cookies)).statusCode,
    ).toBe(204);
    expect((await linha(ch.id)).status).toBe('fechado');
    expect(await eventosDe(ch.id)).toContain('confirmado');
    expect(await eventosDe(ch.id)).not.toContain('fechado_automaticamente');
  });

  it('refuses to confirm after the ticket closed by itself (409, nothing changes)', async () => {
    const x = await cenario();
    const ch = await chamado(x, 'resolvido', { prazoConfirmacao: new Date(Date.now() - 60_000) });
    // The minute job runs after the deadline: the ticket closes alone.
    await executarTarefas(
      {
        db: sistema.db,
        telegram: new TelegramFalso(),
        appUrl: 'http://localhost:5173',
        maxTentativas: 5,
      },
      new Date(),
    );
    expect((await linha(ch.id)).status).toBe('fechado');
    expect(await eventosDe(ch.id)).toContain('fechado_automaticamente');

    const r = await post(t.app, `/api/portal/chamados/${ch.id}/confirmar`, {}, x.dono.cookies);
    expect(r.statusCode).toBe(409);
    expect(r.json().mensagem).toBe('Este chamado já foi encerrado.');
    expect(await eventosDe(ch.id)).not.toContain('confirmado');
    expect(await auditoriaDe('chamado_confirmado')).toEqual([]);
  });

  it('refuses a ticket that is not resolved, and a second confirmation', async () => {
    const x = await cenario();
    for (const estado of ['aberto', 'em_atendimento'] as const) {
      const ch = await chamado(x, estado);
      const r = await post(t.app, `/api/portal/chamados/${ch.id}/confirmar`, {}, x.dono.cookies);
      expect(r.statusCode, estado).toBe(409);
      expect(r.json().mensagem).toContain('ainda não foi marcado como resolvido');
      expect((await linha(ch.id)).status).toBe(estado);
    }
    const ch = await chamado(x, 'resolvido');
    expect(
      (await post(t.app, `/api/portal/chamados/${ch.id}/confirmar`, {}, x.dono.cookies)).statusCode,
    ).toBe(204);
    expect(
      (await post(t.app, `/api/portal/chamados/${ch.id}/confirmar`, {}, x.dono.cookies)).statusCode,
    ).toBe(409);
  });

  it('two confirmations at the same time: one closes, the other is refused', async () => {
    const x = await cenario();
    const ch = await chamado(x, 'resolvido');
    const rs = await Promise.all([
      post(t.app, `/api/portal/chamados/${ch.id}/confirmar`, {}, x.dono.cookies),
      post(t.app, `/api/portal/chamados/${ch.id}/confirmar`, {}, x.gestor.cookies),
    ]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([204, 409]);
    expect((await eventosDe(ch.id)).filter((e) => e === 'confirmado')).toHaveLength(1);
  });
});

describe('"O problema continua" (the three paths, through the API)', () => {
  const corpo = { descricao: 'A internet voltou a cair depois do almoço.' };
  const reabrir = (cookies: Record<string, string>, id: string, body: object = corpo) =>
    post(t.app, `/api/portal/chamados/${id}/reabrir`, body, cookies);

  it('resolved: goes back to em_atendimento with the SAME technician', async () => {
    const x = await cenario();
    const ch = await chamado(x, 'resolvido');
    const r = await reabrir(x.dono.cookies, ch.id);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ id: ch.id, novo: false });
    const depois = await linha(ch.id);
    expect(depois).toMatchObject({
      status: 'em_atendimento',
      responsavelId: x.tec.usuario.id,
      reaberturas: 1,
      resolvidoEm: null,
      prazoConfirmacao: null,
      fechadoEm: null,
    });
    expect(depois.prazoResolucao!.getTime()).toBeGreaterThan(Date.now());
    const ev = (await owner.db.select().from(chamadoEventos)).find((e) => e.tipo === 'reaberto');
    expect(ev?.dados).toMatchObject({ motivo: corpo.descricao, responsavel_id: x.tec.usuario.id });
    expect(ev?.autorId).toBe(x.dono.usuario.id);
    // The description is also in the conversation, public, so the team reads it there.
    const msgs = await comentariosDe(ch.id);
    expect(msgs.map((m) => [m.texto, m.interno])).toEqual([
      [`O problema continua: ${corpo.descricao}`, false],
    ]);
    expect((await auditoriaDe('chamado_reaberto'))[0]).toMatchObject({ entidadeId: ch.id });
    const d = (await get(t.app, `/api/portal/chamados/${ch.id}`, x.dono.cookies)).json();
    expect(d.statusTexto).toBe('Sendo atendido por Carlos');
    await nadaNoTelegram();
  });

  it('resolved without a technician: goes back to aberto', async () => {
    const x = await cenario();
    const ch = await chamado(x, 'resolvido', { semTecnico: true });
    expect((await reabrir(x.dono.cookies, ch.id)).statusCode).toBe(200);
    expect(await linha(ch.id)).toMatchObject({ status: 'aberto', responsavelId: null });
  });

  it('closed for less than 7 days: goes back to aberto with the SAME technician', async () => {
    const x = await cenario();
    for (const horas of [1, 3 * 24, 7 * 24 - 1]) {
      const ch = await chamado(x, 'fechado', { fechadoHa: horas * 3_600_000 });
      const r = await reabrir(x.dono.cookies, ch.id);
      expect(r.statusCode, `${horas} h`).toBe(200);
      expect(r.json()).toMatchObject({ id: ch.id, novo: false });
      expect(await linha(ch.id)).toMatchObject({
        status: 'aberto',
        responsavelId: x.tec.usuario.id,
        reaberturas: 1,
        fechadoEm: null,
      });
    }
    await nadaNoTelegram();
  });

  it('closed for 7 days or more: a NEW ticket, linked to the old one, in the name of who clicked', async () => {
    const x = await cenario();
    const antigo = await chamado(x, 'fechado', { fechadoHa: 7 * DIA + 60_000 });
    const r = await reabrir(x.gestor.cookies, antigo.id);
    expect(r.statusCode).toBe(200);
    const { id, novo, numero } = r.json();
    expect(novo).toBe(true);
    expect(id).not.toBe(antigo.id);
    expect(numero).toMatch(/-2$/);

    const novoChamado = await linha(id);
    expect(novoChamado).toMatchObject({
      chamadoOrigemId: antigo.id,
      clienteId: x.c.id,
      unidadeId: antigo.unidadeId,
      maquinaId: antigo.maquinaId,
      urgenciaDeclarada: antigo.urgenciaDeclarada,
      urgenciaConfirmada: null,
      solicitanteId: x.gestor.usuario.id,
      status: 'aberto',
      responsavelId: null,
      descricao: corpo.descricao,
      reaberturas: 0,
    });
    // The old ticket stays closed, with a record of what happened.
    expect(await linha(antigo.id)).toMatchObject({ status: 'fechado', reaberturas: 0 });
    expect(await eventosDe(antigo.id)).toContain('reaberto_como_novo');
    const ev = (await owner.db.select().from(chamadoEventos)).find(
      (e) => e.tipo === 'reaberto_como_novo',
    );
    expect(ev?.dados).toMatchObject({ novo_chamado_id: id });
    // Both tickets show the link (to who may see them).
    const dNovo = (await get(t.app, `/api/portal/chamados/${id}`, x.gestor.cookies)).json();
    const dAntigo = (
      await get(t.app, `/api/portal/chamados/${antigo.id}`, x.gestor.cookies)
    ).json();
    expect(dNovo.origem).toMatchObject({ id: antigo.id });
    expect(dAntigo.continuacoes).toEqual([{ id, numero }]);
    expect(dAntigo.acoes.reabrir).toBe('novo');
    // A new ticket is a new problem: the group is told, like for any ticket (exactly once, for
    // the NEW ticket, never for the old one), with the allowed content only.
    const fila = (await owner.db.select().from(notificacoes)).filter((n) => n.canal === 'telegram');
    expect(fila.map((n) => [n.tipo, n.referenciaId])).toEqual([['chamado_novo', id]]);
    const telegram = new TelegramFalso();
    await executarTarefas(
      { db: sistema.db, telegram, appUrl: 'http://localhost:5173', maxTentativas: 5 },
      new Date(),
    );
    expect(telegram.mensagens).toHaveLength(1);
    expect(telegram.mensagens[0]).toContain('Chamado novo');
    expect(telegram.mensagens[0]).toContain('Hospital A');
    expect(telegram.mensagens[0]).toContain(novoChamado.titulo);
    expect(telegram.mensagens[0]).toContain(id);
    expect(telegram.mensagens[0]).not.toContain(corpo.descricao);
  });

  it('the 7 days are the same in the API and in the database (one minute either side)', async () => {
    const x = await cenario();
    const quase = await chamado(x, 'fechado', { fechadoHa: 7 * DIA - 60_000 });
    expect((await reabrir(x.dono.cookies, quase.id)).json().novo).toBe(false);
    const passou = await chamado(x, 'fechado', { fechadoHa: 7 * DIA + 60_000 });
    expect((await reabrir(x.dono.cookies, passou.id)).json().novo).toBe(true);
    // The database refuses the direct way too: closed 8 days ago cannot go back to aberto.
    const velho = await chamado(x, 'fechado', { fechadoHa: 8 * DIA });
    const msg = await erroDoBanco(
      comoApp(x.dono.usuario.id, (tx) =>
        tx
          .update(chamados)
          .set({ status: 'aberto', fechadoEm: null })
          .where(eq(chamados.id, velho.id)),
      ),
    );
    expect(msg).toContain('reabertura_expirada');
  });

  it('a ticket that is still being handled cannot be "reopened"', async () => {
    const x = await cenario();
    for (const estado of ['aberto', 'em_atendimento'] as const) {
      const ch = await chamado(x, estado);
      const r = await reabrir(x.dono.cookies, ch.id);
      expect(r.statusCode, estado).toBe(409);
      expect(r.json().mensagem).toContain('ainda está em atendimento');
      expect((await linha(ch.id)).status).toBe(estado);
    }
  });

  it('the description is required, with at least 10 letters, and nothing else is accepted', async () => {
    const x = await cenario();
    const ch = await chamado(x, 'resolvido');
    for (const body of [
      {},
      { descricao: '' },
      { descricao: '   ' },
      { descricao: 'curta' },
      { descricao: 'x'.repeat(1501) },
      { ...corpo, status: 'aberto' },
      { ...corpo, responsavelId: x.tec.usuario.id },
    ]) {
      const r = await reabrir(x.dono.cookies, ch.id, body);
      expect(r.statusCode, JSON.stringify(body).slice(0, 60)).toBe(400);
    }
    expect((await linha(ch.id)).status).toBe('resolvido');
    expect(await comentariosDe(ch.id)).toEqual([]);
  });

  it('the panel of the assignee gets a notice (the store managers when nobody is assigned)', async () => {
    const x = await cenario();
    const gestorLoja = await usuarioLogado(t.app, { perfis: ['gestor'] });
    const comTecnico = await chamado(x, 'resolvido');
    const semTecnico = await chamado(x, 'resolvido', { semTecnico: true });
    await reabrir(x.dono.cookies, comTecnico.id);
    await reabrir(x.dono.cookies, semTecnico.id);
    const avisos = (await owner.db.select().from(notificacoes)).filter(
      (n) => n.tipo === 'reaberto',
    );
    expect(avisos.every((n) => n.canal === 'painel')).toBe(true);
    expect(avisos.find((n) => n.referenciaId === comTecnico.id)?.destinatarioId).toBe(
      x.tec.usuario.id,
    );
    expect(avisos.find((n) => n.referenciaId === semTecnico.id)?.destinatarioId).toBe(
      gestorLoja.usuario.id,
    );
  });
});

describe('comments', () => {
  const comentar = (cookies: Record<string, string>, id: string, body: object) =>
    post(t.app, `/api/portal/chamados/${id}/comentarios`, body, cookies);

  it('posts a public comment, shown as "Você", and warns the assignee in the panel', async () => {
    const x = await cenario();
    const ch = await chamado(x, 'em_atendimento');
    const r = await comentar(x.dono.cookies, ch.id, { texto: 'Continua sem internet.' });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({
      autor: 'Você',
      daEquipe: false,
      texto: 'Continua sem internet.',
    });
    const [linhaDb] = await comentariosDe(ch.id);
    expect(linhaDb).toMatchObject({ autorId: x.dono.usuario.id, interno: false });
    const aviso = (await owner.db.select().from(notificacoes)).find((n) => n.tipo === 'comentario');
    expect(aviso).toMatchObject({
      canal: 'painel',
      destinatarioId: x.tec.usuario.id,
      referenciaId: ch.id,
    });
    expect((await auditoriaDe('chamado_comentado'))[0]).toMatchObject({ entidadeId: ch.id });
    const d = (await get(t.app, `/api/portal/chamados/${ch.id}`, x.dono.cookies)).json();
    expect(d.comentarios.map((m: { autor: string }) => m.autor)).toEqual(['Você']);
    // The assignee sees it in the team ticket, as a customer comment.
    const equipe = (await get(t.app, `/api/chamados/${ch.id}`, x.tec.cookies)).json();
    expect(equipe.comentarios.map((m: { texto: string }) => m.texto)).toContain(
      'Continua sem internet.',
    );
    await nadaNoTelegram();
  });

  it('without an assignee the store managers are warned', async () => {
    const x = await cenario();
    const gestorLoja = await usuarioLogado(t.app, { perfis: ['gestor'] });
    const ch = await chamado(x, 'aberto', { semTecnico: true });
    await comentar(x.dono.cookies, ch.id, { texto: 'Alguém pode ver isso?' });
    const aviso = (await owner.db.select().from(notificacoes)).find((n) => n.tipo === 'comentario');
    expect(aviso?.destinatarioId).toBe(gestorLoja.usuario.id);
    await nadaNoTelegram();
  });

  it('stores HTML and scripts as plain text (escaping is done on display)', async () => {
    const x = await cenario();
    const ch = await chamado(x, 'em_atendimento');
    const perigoso = '<script>window.__x=1</script><img src=x onerror="alert(1)"> & "aspas"';
    const r = await comentar(x.dono.cookies, ch.id, { texto: perigoso });
    expect(r.statusCode).toBe(201);
    // Kept as typed, returned as JSON data (never as a page).
    expect(r.json().texto).toBe(perigoso);
    expect(r.headers['content-type']).toContain('application/json');
    const d = await get(t.app, `/api/portal/chamados/${ch.id}`, x.dono.cookies);
    expect(d.headers['content-type']).toContain('application/json');
    expect(d.json().comentarios[0].texto).toBe(perigoso);
  });

  it('refuses a closed ticket, empty text, text above 2,000 characters and extra fields', async () => {
    const x = await cenario();
    const fechado = await chamado(x, 'fechado');
    const r = await comentar(x.dono.cookies, fechado.id, { texto: 'Oi' });
    expect(r.statusCode).toBe(409);
    expect(r.json().mensagem).toContain('encerrado');
    const aberto = await chamado(x, 'em_atendimento');
    for (const body of [
      {},
      { texto: '' },
      { texto: '   ' },
      { texto: 'x'.repeat(2001) },
      { texto: 'ok', interno: true },
      { texto: 'ok', autorId: x.tec.usuario.id },
    ]) {
      expect(
        (await comentar(x.dono.cookies, aberto.id, body)).statusCode,
        JSON.stringify(body).slice(0, 40),
      ).toBe(400);
    }
    expect(
      (await comentar(x.dono.cookies, aberto.id, { texto: 'x'.repeat(2000) })).statusCode,
    ).toBe(201);
    expect(await comentariosDe(fechado.id)).toEqual([]);
  });

  it('60 per hour per user, counted by the database, even in parallel', async () => {
    const x = await cenario();
    const ch = await chamado(x, 'em_atendimento');
    const respostas = await Promise.all(
      Array.from({ length: 64 }, (_, i) =>
        comentar(x.dono.cookies, ch.id, { texto: `Mensagem ${i}` }),
      ),
    );
    expect(respostas.filter((r) => r.statusCode === 201)).toHaveLength(60);
    const barradas = respostas.filter((r) => r.statusCode === 429);
    expect(barradas).toHaveLength(4);
    expect(barradas[0]?.json().mensagem).toContain('muitas mensagens');
    expect(await comentariosDe(ch.id)).toHaveLength(60);
    // Another user is not affected, and old comments stop counting after one hour.
    expect((await comentar(x.gestor.cookies, ch.id, { texto: 'Eu também.' })).statusCode).toBe(201);
    await owner.db
      .update(chamadoComentarios)
      .set({ criadoEm: new Date(Date.now() - 2 * 3_600_000) })
      .where(eq(chamadoComentarios.autorId, x.dono.usuario.id));
    expect((await comentar(x.dono.cookies, ch.id, { texto: 'De novo.' })).statusCode).toBe(201);
  });

  it('the limit and the rules also hold in the database, with the API out of the way', async () => {
    const x = await cenario();
    const ch = await chamado(x, 'em_atendimento');
    const fechado = await chamado(x, 'fechado');
    const inserir = (chamadoId: string, texto: string) =>
      comoApp(x.dono.usuario.id, (tx) =>
        tx.insert(chamadoComentarios).values({
          chamadoId,
          clienteId: x.c.id,
          autorId: x.dono.usuario.id,
          texto,
          interno: false,
        }),
      );
    expect(await erroDoBanco(inserir(fechado.id, 'oi'))).toContain('comentario_chamado_fechado');
    expect(await erroDoBanco(inserir(ch.id, '   '))).toContain('comentario_invalido');
    expect(await erroDoBanco(inserir(ch.id, 'x'.repeat(2001)))).toContain('comentario_invalido');
  });

  it('comments are never edited or deleted: no route, and no database permission', async () => {
    const x = await cenario();
    const ch = await chamado(x, 'em_atendimento');
    const id = (await comentar(x.dono.cookies, ch.id, { texto: 'Original' })).json().id;
    for (const metodo of ['PUT', 'PATCH', 'DELETE'] as const) {
      const r = await t.app.inject({
        method: metodo,
        url: `/api/portal/chamados/${ch.id}/comentarios/${id}`,
        payload: metodo === 'DELETE' ? undefined : { texto: 'Alterado' },
        cookies: x.dono.cookies,
        headers: { origin: 'http://localhost:5173' },
      });
      expect(r.statusCode, metodo).toBe(404);
    }
    const alterar = comoApp(x.dono.usuario.id, (tx) =>
      tx.update(chamadoComentarios).set({ texto: 'Alterado' }).where(eq(chamadoComentarios.id, id)),
    );
    expect(await erroDoBanco(alterar)).toContain('permission denied');
    const apagar = comoApp(x.dono.usuario.id, (tx) =>
      tx.delete(chamadoComentarios).where(eq(chamadoComentarios.id, id)),
    );
    expect(await erroDoBanco(apagar)).toContain('permission denied');
    expect((await comentariosDe(ch.id))[0]?.texto).toBe('Original');
  });
});

describe('what the screen may do, decided by the server', () => {
  it('lists the actions for every state of a ticket', async () => {
    const x = await cenario();
    const quadro = async (ch: { id: string }) =>
      (await get(t.app, `/api/portal/chamados/${ch.id}`, x.dono.cookies)).json().acoes;
    expect(await quadro(await chamado(x, 'aberto'))).toEqual({
      comentar: true,
      confirmar: false,
      reabrir: null,
    });
    expect(await quadro(await chamado(x, 'em_atendimento'))).toEqual({
      comentar: true,
      confirmar: false,
      reabrir: null,
    });
    expect(await quadro(await chamado(x, 'resolvido'))).toEqual({
      comentar: true,
      confirmar: true,
      reabrir: 'mesmo',
    });
    expect(await quadro(await chamado(x, 'fechado', { fechadoHa: 2 * DIA }))).toEqual({
      comentar: false,
      confirmar: false,
      reabrir: 'mesmo',
    });
    expect(await quadro(await chamado(x, 'fechado', { fechadoHa: 9 * DIA }))).toEqual({
      comentar: false,
      confirmar: false,
      reabrir: 'novo',
    });
  });
});

describe('business days left to confirm, from the SLA calendar (server side)', () => {
  /** A resolved ticket whose confirmation deadline was counted with the real calendar. */
  async function resolvidoEm(x: Cen, resolvido: Date, prazo: Date) {
    const ch = await criarChamado(x.c, {
      solicitanteId: x.dono.usuario.id,
      responsavelId: x.tec.usuario.id,
    });
    await owner.db.update(chamados).set({ status: 'em_atendimento' }).where(eq(chamados.id, ch.id));
    await owner.db
      .update(chamados)
      .set({
        status: 'resolvido',
        resumoSolucao: 'ok',
        resolvidoEm: resolvido,
        prazoConfirmacao: prazo,
      })
      .where(eq(chamados.id, ch.id));
    return ch;
  }
  async function detalheEm(x: Cen, quando: Date, id: string) {
    const app = await criarAppTeste({ agora: () => quando });
    try {
      const { entrar } = await import('./helpers/app.js');
      const cookies = await entrar(app.app, x.dono.usuario);
      return (await get(app.app, `/api/portal/chamados/${id}`, cookies)).json();
    } finally {
      await app.app.close();
    }
  }

  it('resolved on a Friday afternoon: 3 business days, then fewer as working time passes', async () => {
    const x = await cenario();
    // Friday 16/10/2026 16:00 -> deadline Wednesday 21/10 10:30 (Saturday counts 4 h).
    const ch = await resolvidoEm(
      x,
      instanteLocal('2026-10-16', '16:00'),
      instanteLocal('2026-10-21', '10:30'),
    );
    const sexta = await detalheEm(x, instanteLocal('2026-10-16', '16:00'), ch.id);
    expect(sexta.diasUteisRestantes).toBe(3);
    expect(sexta.prazoConfirmacaoTexto).toBe('Faltam 3 dias úteis para confirmar.');
    // Sunday uses no time: still 3 (20 h left on Saturday noon, 20 h on Sunday).
    const domingo = await detalheEm(x, instanteLocal('2026-10-18', '15:00'), ch.id);
    expect(domingo.diasUteisRestantes).toBe(3);
    // Tuesday 17:00: 1 h + Wednesday 2 h left = less than one business day.
    const terca = await detalheEm(x, instanteLocal('2026-10-20', '17:00'), ch.id);
    expect(terca.diasUteisRestantes).toBe(1);
    expect(terca.prazoConfirmacaoTexto).toBe('Falta menos de 1 dia útil para confirmar.');
  });

  it('close to a closed holiday: Independência (Monday 07/09/2026) spends no time', async () => {
    const x = await cenario();
    // Friday 04/09 16:00 -> Thursday 10/09 10:30 (one business day later than without the holiday).
    const ch = await resolvidoEm(
      x,
      instanteLocal('2026-09-04', '16:00'),
      instanteLocal('2026-09-10', '10:30'),
    );
    const feriado = await detalheEm(x, instanteLocal('2026-09-07', '12:00'), ch.id);
    // The holiday leaves 18 h (Tue 8 + Wed 8 + Thu 2) = 3 started days, not the 2 a calendar count would give.
    expect(feriado.diasUteisRestantes).toBe(3);
    expect(feriado.prazoConfirmacaoTexto).toBe('Faltam 3 dias úteis para confirmar.');
    const domingo = await detalheEm(x, instanteLocal('2026-09-06', '15:00'), ch.id);
    expect(domingo.diasUteisRestantes).toBe(feriado.diasUteisRestantes);
  });

  it('only while resolved: no count on other states, and "termina agora" past the deadline', async () => {
    const x = await cenario();
    const aberto = await chamado(x, 'aberto');
    const d = (await get(t.app, `/api/portal/chamados/${aberto.id}`, x.dono.cookies)).json();
    expect(d.diasUteisRestantes).toBeNull();
    expect(d.prazoConfirmacaoTexto).toBeNull();
    const ch = await resolvidoEm(
      x,
      instanteLocal('2026-10-16', '16:00'),
      instanteLocal('2026-10-21', '10:30'),
    );
    const depois = await detalheEm(x, instanteLocal('2026-10-21', '11:00'), ch.id);
    expect(depois.diasUteisRestantes).toBe(0);
    expect(depois.prazoConfirmacaoTexto).toBe('O prazo para confirmar termina agora.');
  });
});

describe('Telegram in step 9: comments and reopenings are noise; a NEW ticket is not', () => {
  const nova = { descricao: 'Voltou a falhar de novo.' };

  it('comment, confirm and reopening of an existing ticket: the group gets nothing', async () => {
    const x = await cenario();
    const a = await chamado(x, 'em_atendimento');
    await post(t.app, `/api/portal/chamados/${a.id}/comentarios`, { texto: 'Olá' }, x.dono.cookies);
    const b = await chamado(x, 'resolvido');
    await post(t.app, `/api/portal/chamados/${b.id}/confirmar`, {}, x.dono.cookies);
    const c = await chamado(x, 'resolvido');
    await post(t.app, `/api/portal/chamados/${c.id}/reabrir`, nova, x.dono.cookies);
    const d = await chamado(x, 'fechado', { fechadoHa: 2 * DIA });
    await post(t.app, `/api/portal/chamados/${d.id}/reabrir`, nova, x.dono.cookies);
    await nadaNoTelegram();
    const canais = new Set((await owner.db.select().from(notificacoes)).map((n) => n.canal));
    // The test data is moved between statuses by the system, which legitimately tells the customer
    // (panel and e-mail, step 11). What matters here: nothing for the team group, nothing else.
    expect([...canais].sort()).toEqual(['email', 'painel']);
  });

  it('a new ticket opened by "O problema continua" is announced as a critical one when it is critical', async () => {
    const x = await cenario();
    const antigo = await criarChamado(x.c, {
      solicitanteId: x.dono.usuario.id,
      responsavelId: x.tec.usuario.id,
      titulo: 'Servidor fora do ar',
      urgenciaDeclarada: 'critica',
    });
    await owner.db
      .update(chamados)
      .set({ status: 'em_atendimento' })
      .where(eq(chamados.id, antigo.id));
    await owner.db
      .update(chamados)
      .set({
        status: 'resolvido',
        resumoSolucao: 'ok',
        resolvidoEm: new Date(),
        prazoConfirmacao: new Date(Date.now() + DIA),
      })
      .where(eq(chamados.id, antigo.id));
    await owner.db
      .update(chamados)
      .set({ status: 'fechado', fechadoEm: new Date(Date.now() - 9 * DIA) })
      .where(eq(chamados.id, antigo.id));
    const segredo = 'DESCRICAO-SECRETA-DA-REABERTURA';
    const r = await post(
      t.app,
      `/api/portal/chamados/${antigo.id}/reabrir`,
      { descricao: `Caiu de novo. ${segredo}` },
      x.dono.cookies,
    );
    expect(r.json().novo).toBe(true);
    const fila = (await owner.db.select().from(notificacoes)).filter((n) => n.canal === 'telegram');
    expect(fila.map((n) => n.tipo)).toEqual(['chamado_critico']);
    const telegram = new TelegramFalso();
    await executarTarefas(
      { db: sistema.db, telegram, appUrl: 'http://localhost:5173', maxTentativas: 5 },
      new Date(),
    );
    expect(telegram.mensagens).toHaveLength(1);
    expect(telegram.mensagens[0]).toContain('Chamado crítico');
    expect(telegram.mensagens[0]).toContain('Crítico');
    expect(telegram.mensagens[0]).toContain('Servidor fora do ar');
    expect(telegram.mensagens[0]).not.toContain(segredo);
    expect(telegram.mensagens.join('\n')).not.toContain('Caiu de novo');
  });
});
