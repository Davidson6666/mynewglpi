import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditoria,
  chamadoEventos,
  chamados,
  notificacoes,
  sessoesRemotas,
} from '../src/db/schema.js';
import { criarAppTeste, get, post, usuarioLogado, type Cookies } from './helpers/app.js';
import {
  criarCliente,
  criarMaquina,
  criarUsuario,
  encerrarConexoes,
  limparBanco,
  owner,
} from './helpers/db.js';

let app: FastifyInstance;

beforeAll(async () => {
  ({ app } = await criarAppTeste());
});
afterAll(async () => {
  await app.close();
  await encerrarConexoes();
});
beforeEach(limparBanco);

type Cliente = Awaited<ReturnType<typeof criarCliente>>;

async function cenario() {
  const c = await criarCliente('Hospital Exemplo');
  const m = await criarMaquina(c, { nome: 'RECEPCAO-01', anydeskId: '123456789' });
  const tec = await usuarioLogado(app, { perfis: ['tecnico'], carteira: [c.id] });
  return { c, m, tec };
}

async function abrir(cookies: Cookies, c: Cliente, extra: Record<string, unknown> = {}) {
  const r = await post(
    app,
    '/api/chamados',
    {
      clienteId: c.id,
      titulo: 'Computador não liga',
      descricao: 'Desde ontem',
      urgenciaDeclarada: 'media',
      ...extra,
    },
    cookies,
  );
  if (r.statusCode !== 201) throw new Error(`open failed: ${r.statusCode} ${r.body}`);
  return r.json() as { id: string; numero: number };
}

const eventos = async (chamadoId: string) =>
  owner.db
    .select()
    .from(chamadoEventos)
    .where(eq(chamadoEventos.chamadoId, chamadoId))
    .orderBy(chamadoEventos.criadoEm);

describe('opening', () => {
  it('numbers per customer, computes the deadlines and queues the group notification', async () => {
    const { c, tec } = await cenario();
    const antes = Date.now();
    const a1 = await abrir(tec.cookies, c, { urgenciaDeclarada: 'critica' });
    const a2 = await abrir(tec.cookies, c);
    expect([a1.numero, a2.numero]).toEqual([1, 2]);
    const [ch] = await owner.db.select().from(chamados).where(eq(chamados.id, a1.id));
    const resposta = ch!.prazoPrimeiroAtendimento.getTime() - ch!.abertoEm.getTime();
    expect(resposta).toBe(60 * 60_000);
    expect(ch!.prazoResolucao!.getTime()).toBe(ch!.abertoEm.getTime() + 240 * 60_000);
    expect(ch!.abertoEm.getTime()).toBeGreaterThanOrEqual(antes - 1000);
    const ns = await owner.db
      .select()
      .from(notificacoes)
      .where(eq(notificacoes.referenciaId, a1.id));
    expect(ns.map((n) => [n.canal, n.tipo, n.status])).toEqual([
      ['telegram', 'chamado_critico', 'pendente'],
    ]);
    expect((await eventos(a1.id)).map((e) => e.tipo)).toEqual(['aberto']);
  });

  it('a machine of another customer is refused', async () => {
    const { c, tec } = await cenario();
    const outro = await criarCliente();
    const mo = await criarMaquina(outro);
    const r = await post(
      app,
      '/api/chamados',
      {
        clienteId: c.id,
        maquinaId: mo.id,
        titulo: 'xxx',
        descricao: 'xxx',
        urgenciaDeclarada: 'baixa',
      },
      tec.cookies,
    );
    expect(r.statusCode).toBe(400);
  });

  it('is found in the global search by its number', async () => {
    const { c, tec } = await cenario();
    const a = await abrir(tec.cookies, c);
    const r = await get(app, `/api/busca?q=${c.codigoCliente}-${a.numero}`, tec.cookies);
    expect(r.json().chamados.map((x: { id: string }) => x.id)).toEqual([a.id]);
  });
});

describe('working the ticket', () => {
  it('assuming sets the technician, starts the work and records the first response', async () => {
    const { c, tec } = await cenario();
    const a = await abrir(tec.cookies, c);
    expect((await post(app, `/api/chamados/${a.id}/assumir`, {}, tec.cookies)).statusCode).toBe(
      204,
    );
    const [ch] = await owner.db.select().from(chamados).where(eq(chamados.id, a.id));
    expect(ch).toMatchObject({ responsavelId: tec.usuario.id, status: 'em_atendimento' });
    expect(ch?.primeiroAtendimentoEm).not.toBeNull();
    expect((await eventos(a.id)).map((e) => e.tipo)).toEqual([
      'aberto',
      'status_alterado',
      'assumido',
      'primeiro_atendimento',
    ]);
  });

  it('changing the confirmed urgency without a reason is refused (criterion 11)', async () => {
    const { c, tec } = await cenario();
    const a = await abrir(tec.cookies, c);
    const sem = await post(
      app,
      `/api/chamados/${a.id}/urgencia`,
      { urgencia: 'alta' },
      tec.cookies,
    );
    expect(sem.statusCode).toBe(400);
    expect(sem.json().campos.motivo).toBe('Explique o motivo da mudança de urgência.');
    expect(
      (await post(app, `/api/chamados/${a.id}/urgencia`, { urgencia: 'media' }, tec.cookies))
        .statusCode,
    ).toBe(204);
    await post(
      app,
      `/api/chamados/${a.id}/urgencia`,
      { urgencia: 'alta', motivo: 'Setor financeiro parado' },
      tec.cookies,
    );
    const ev = await eventos(a.id);
    expect(ev.find((e) => e.tipo === 'urgencia_confirmada')?.dados).toEqual({ urgencia: 'media' });
    expect(ev.find((e) => e.tipo === 'urgencia_alterada')?.dados).toEqual({
      de: 'media',
      para: 'alta',
      motivo: 'Setor financeiro parado',
    });
    const [ch] = await owner.db.select().from(chamados).where(eq(chamados.id, a.id));
    expect(ch?.prazoPrimeiroAtendimento.getTime()).toBe(ch!.abertoEm.getTime() + 240 * 60_000);
  });

  it('an invalid transition through the API is refused (criterion 3)', async () => {
    const { c, tec } = await cenario();
    const a = await abrir(tec.cookies, c);
    await post(app, `/api/chamados/${a.id}/resolver`, { resumo: 'Cabo trocado' }, tec.cookies);
    await post(app, `/api/chamados/${a.id}/confirmar`, {}, tec.cookies);
    const r = await post(
      app,
      `/api/chamados/${a.id}/status`,
      { status: 'em_atendimento' },
      tec.cookies,
    );
    expect(r.statusCode).toBe(409);
    expect(r.json().mensagem).toBe('Essa mudança de status não é permitida para este chamado.');
  });

  it('pausing stops the resolution clock; resuming restarts it', async () => {
    const { c, tec } = await cenario();
    const a = await abrir(tec.cookies, c, { urgenciaDeclarada: 'critica' });
    await post(app, `/api/chamados/${a.id}/status`, { status: 'aguardando_peca' }, tec.cookies);
    const [pausado] = await owner.db.select().from(chamados).where(eq(chamados.id, a.id));
    expect(pausado?.prazoResolucao).toBeNull();
    await post(app, `/api/chamados/${a.id}/status`, { status: 'em_atendimento' }, tec.cookies);
    const [retomado] = await owner.db.select().from(chamados).where(eq(chamados.id, a.id));
    expect(retomado!.prazoResolucao!.getTime()).toBeGreaterThan(
      retomado!.abertoEm.getTime() + 240 * 60_000,
    );
  });

  it('internal notes do not count as first response; replies to the customer do', async () => {
    const { c, tec } = await cenario();
    const a = await abrir(tec.cookies, c);
    await post(
      app,
      `/api/chamados/${a.id}/comentarios`,
      { texto: 'Anotação interna', interno: true },
      tec.cookies,
    );
    let [ch] = await owner.db.select().from(chamados).where(eq(chamados.id, a.id));
    expect(ch?.primeiroAtendimentoEm).toBeNull();
    await post(
      app,
      `/api/chamados/${a.id}/comentarios`,
      { texto: 'Estamos verificando', interno: false },
      tec.cookies,
    );
    [ch] = await owner.db.select().from(chamados).where(eq(chamados.id, a.id));
    expect(ch?.primeiroAtendimentoEm).not.toBeNull();
  });

  it('a comment notifies the assignee in the panel', async () => {
    const { c, tec } = await cenario();
    const a = await abrir(tec.cookies, c);
    await post(app, `/api/chamados/${a.id}/assumir`, {}, tec.cookies);
    const gestor = await usuarioLogado(app, { perfis: ['gestor'] });
    await post(
      app,
      `/api/chamados/${a.id}/comentarios`,
      { texto: 'Prioridade', interno: true },
      gestor.cookies,
    );
    const painel = (await get(app, '/api/notificacoes', tec.cookies)).json();
    expect(painel.map((n: { tipo: string }) => n.tipo)).toEqual(['comentario']);
  });

  it('only managers assign to someone else', async () => {
    const { c, tec } = await cenario();
    const a = await abrir(tec.cookies, c);
    const outro = await criarUsuario({ perfis: ['tecnico'], carteira: [c.id] });
    expect(
      (await post(app, `/api/chamados/${a.id}/atribuir`, { responsavelId: outro.id }, tec.cookies))
        .statusCode,
    ).toBe(403);
    const gestor = await usuarioLogado(app, { perfis: ['gestor'] });
    expect(
      (
        await post(
          app,
          `/api/chamados/${a.id}/atribuir`,
          { responsavelId: outro.id },
          gestor.cookies,
        )
      ).statusCode,
    ).toBe(204);
    const ev = (await eventos(a.id)).find((e) => e.tipo === 'atribuido');
    expect(ev?.dados).toEqual({ responsavel_id: outro.id, de: null });
  });

  it('a visit pauses the ticket; leaving for it resumes the work', async () => {
    const { c, tec } = await cenario();
    const a = await abrir(tec.cookies, c);
    await post(
      app,
      `/api/chamados/${a.id}/visitas`,
      { agendadaPara: '2026-12-01T13:00:00-03:00' },
      tec.cookies,
    );
    const [agendado] = await owner.db.select().from(chamados).where(eq(chamados.id, a.id));
    expect(agendado?.status).toBe('visita_agendada');
    const detalhe = (await get(app, `/api/chamados/${a.id}`, tec.cookies)).json();
    await post(app, `/api/visitas/${detalhe.visitas[0].id}/marco`, { marco: 'saida' }, tec.cookies);
    const [saiu] = await owner.db.select().from(chamados).where(eq(chamados.id, a.id));
    expect(saiu?.status).toBe('em_atendimento');
  });
});

describe('resolution and reopening (criterion 22)', () => {
  it('resolving requires a summary and sets the confirmation deadline', async () => {
    const { c, tec } = await cenario();
    const a = await abrir(tec.cookies, c);
    expect(
      (await post(app, `/api/chamados/${a.id}/resolver`, { resumo: '' }, tec.cookies)).statusCode,
    ).toBe(400);
    await post(app, `/api/chamados/${a.id}/resolver`, { resumo: 'Fonte substituída' }, tec.cookies);
    const [ch] = await owner.db.select().from(chamados).where(eq(chamados.id, a.id));
    expect(ch).toMatchObject({ status: 'resolvido', resumoSolucao: 'Fonte substituída' });
    expect(ch!.prazoConfirmacao!.getTime()).toBeGreaterThan(
      ch!.resolvidoEm!.getTime() + 24 * 3_600_000,
    );
  });

  it('within 7 days the same ticket reopens with the same technician', async () => {
    const { c, tec } = await cenario();
    const a = await abrir(tec.cookies, c);
    await post(app, `/api/chamados/${a.id}/assumir`, {}, tec.cookies);
    await post(app, `/api/chamados/${a.id}/resolver`, { resumo: 'Reiniciado' }, tec.cookies);
    await post(app, `/api/chamados/${a.id}/confirmar`, {}, tec.cookies);
    const r = await post(
      app,
      `/api/chamados/${a.id}/reabrir`,
      { motivo: 'Voltou a travar' },
      tec.cookies,
    );
    expect(r.json()).toEqual({ id: a.id, novo: false });
    const [ch] = await owner.db.select().from(chamados).where(eq(chamados.id, a.id));
    expect(ch).toMatchObject({ status: 'aberto', responsavelId: tec.usuario.id, reaberturas: 1 });
  });

  it('a resolved (not closed) ticket goes back to em_atendimento with the same technician', async () => {
    const { c, tec } = await cenario();
    const a = await abrir(tec.cookies, c);
    await post(app, `/api/chamados/${a.id}/assumir`, {}, tec.cookies);
    await post(app, `/api/chamados/${a.id}/resolver`, { resumo: 'Reiniciado' }, tec.cookies);
    const r = await post(
      app,
      `/api/chamados/${a.id}/reabrir`,
      { motivo: 'Voltou a travar' },
      tec.cookies,
    );
    expect(r.json()).toEqual({ id: a.id, novo: false });
    const [ch] = await owner.db.select().from(chamados).where(eq(chamados.id, a.id));
    expect(ch).toMatchObject({
      status: 'em_atendimento',
      responsavelId: tec.usuario.id,
      reaberturas: 1,
    });
  });

  it('after 7 days a new ticket is created, linked to the old one', async () => {
    const { c, tec } = await cenario();
    const a = await abrir(tec.cookies, c);
    await post(app, `/api/chamados/${a.id}/resolver`, { resumo: 'Reiniciado' }, tec.cookies);
    await post(app, `/api/chamados/${a.id}/confirmar`, {}, tec.cookies);
    await owner.db
      .update(chamados)
      .set({ fechadoEm: new Date(Date.now() - 8 * 86_400_000) })
      .where(eq(chamados.id, a.id));
    const r = await post(
      app,
      `/api/chamados/${a.id}/reabrir`,
      { motivo: 'Voltou a travar' },
      tec.cookies,
    );
    expect(r.json().novo).toBe(true);
    const [novo] = await owner.db.select().from(chamados).where(eq(chamados.id, r.json().id));
    expect(novo).toMatchObject({ chamadoOrigemId: a.id, status: 'aberto', numero: 2 });
    const [antigo] = await owner.db.select().from(chamados).where(eq(chamados.id, a.id));
    expect(antigo?.status).toBe('fechado');
    expect((await eventos(a.id)).at(-1)?.tipo).toBe('reaberto_como_novo');
  });
});

describe('remote sessions', () => {
  it('only inside an open ticket (criterion 12)', async () => {
    const { c, m, tec } = await cenario();
    const a = await abrir(tec.cookies, c, { maquinaId: m.id });
    await post(app, `/api/chamados/${a.id}/resolver`, { resumo: 'Cabo trocado' }, tec.cookies);
    const r = await post(
      app,
      `/api/chamados/${a.id}/sessoes`,
      { modo: 'com_confirmacao' },
      tec.cookies,
    );
    expect(r.statusCode).toBe(400);
    expect(await owner.db.select().from(sessoesRemotas)).toEqual([]);
  });

  it('records the attempt, opens the AnyDesk link and audits the ID reveal (criterion 16)', async () => {
    const { c, m, tec } = await cenario();
    const a = await abrir(tec.cookies, c, { maquinaId: m.id });
    const r = await post(
      app,
      `/api/chamados/${a.id}/sessoes`,
      { modo: 'nao_atendido', pessoaAceitouNome: 'Maria' },
      tec.cookies,
    );
    expect(r.statusCode).toBe(201);
    expect(r.json().link).toBe('anydesk://123456789');
    const [s] = await owner.db.select().from(sessoesRemotas);
    expect(s).toMatchObject({
      tecnicoId: tec.usuario.id,
      clienteId: c.id,
      maquinaId: m.id,
      chamadoId: a.id,
      modo: 'nao_atendido',
      resultado: 'tentativa',
      confirmadaPeloAgente: false,
      pessoaAceitouNome: 'Maria',
    });
    const tipos = (await eventos(a.id)).map((e) => e.tipo);
    expect(tipos).toEqual(expect.arrayContaining(['sessao_iniciada', 'modo_acesso_alterado']));
    const [aud] = await owner.db
      .select()
      .from(auditoria)
      .where(eq(auditoria.acao, 'dado_sensivel_visualizado'));
    expect(aud?.detalhes).toEqual({ campo: 'anydesk_id', maquina_id: m.id });
    expect(JSON.stringify(await owner.db.select().from(auditoria))).not.toContain('123456789');

    const fim = await post(
      app,
      `/api/sessoes/${r.json().sessaoId}/encerrar`,
      { resultado: 'concluida' },
      tec.cookies,
    );
    expect(fim.statusCode).toBe(204);
    const de_novo = await post(
      app,
      `/api/sessoes/${r.json().sessaoId}/encerrar`,
      { resultado: 'cancelada' },
      tec.cookies,
    );
    expect(de_novo.statusCode).toBe(400);
    const encerrada = (await eventos(a.id)).find((e) => e.tipo === 'sessao_encerrada');
    expect(encerrada?.dados).toMatchObject({
      resultado: 'concluida',
      fim_informado_pelo_tecnico: true,
    });
  });

  it('revealing the AnyDesk ID and opening the machine history are audited (criteria 16 and 17)', async () => {
    const { m, tec } = await cenario();
    const r = await post(app, `/api/maquinas/${m.id}/anydesk`, {}, tec.cookies);
    expect(r.json()).toEqual({ anydeskId: '123456789' });
    await get(app, `/api/maquinas/${m.id}/historico`, tec.cookies);
    const lidos = await owner.db
      .select()
      .from(auditoria)
      .where(
        and(
          eq(auditoria.acao, 'dado_sensivel_visualizado'),
          eq(auditoria.usuarioId, tec.usuario.id),
        ),
      );
    expect(lidos.map((l) => l.detalhes)).toEqual([
      { campo: 'anydesk_id', maquina_id: m.id },
      { campo: 'historico_maquina', maquina_id: m.id },
    ]);
  });

  it('customer users cannot reveal AnyDesk IDs', async () => {
    const { c, m } = await cenario();
    const cli = await usuarioLogado(app, {
      perfis: ['cliente'],
      clientes: [c.id],
      unidades: [{ clienteId: c.id, unidadeId: c.unidadeId }],
    });
    expect((await post(app, `/api/maquinas/${m.id}/anydesk`, {}, cli.cookies)).statusCode).toBe(
      404,
    );
  });
});

describe('business hours and holidays', () => {
  it('managers add and remove holidays (audited); technicians cannot', async () => {
    await cenario();
    const tec = await usuarioLogado(app, { perfis: ['tecnico'] });
    const feriado = { data: '2027-11-20', descricao: 'Feriado municipal (teste)', tipo: 'fechado' };
    expect((await post(app, '/api/feriados', feriado, tec.cookies)).statusCode).toBe(403);
    const gestor = await usuarioLogado(app, { perfis: ['gestor'] });
    const r = await post(app, '/api/feriados', feriado, gestor.cookies);
    expect(r.statusCode).toBe(201);
    const reduzido = await post(
      app,
      '/api/feriados',
      { data: '2027-12-24', descricao: 'Véspera', tipo: 'horario_reduzido' },
      gestor.cookies,
    );
    expect(reduzido.statusCode).toBe(400);
    const del = await app.inject({
      method: 'DELETE',
      url: `/api/feriados/${r.json().id}`,
      cookies: gestor.cookies,
      headers: { origin: 'http://localhost:5173' },
    });
    expect(del.statusCode).toBe(204);
    const acoes = (await owner.db.select().from(auditoria)).map((a) => a.acao);
    expect(acoes).toEqual(expect.arrayContaining(['feriado_criado', 'feriado_removido']));
  });
});
