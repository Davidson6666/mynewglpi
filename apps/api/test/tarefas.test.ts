import { instanteLocal } from '@glpi/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { executarTarefas } from '../src/chamados/tarefas.js';
import { TelegramFalso } from '../src/chamados/telegram.js';
import { chamadoEventos, chamados, notificacaoEnvios, notificacoes } from '../src/db/schema.js';
import { criarAppTeste, get, usuarioLogado } from './helpers/app.js';
import {
  criarChamado,
  criarCliente,
  criarUsuario,
  encerrarConexoes,
  limparBanco,
  owner,
  sistema,
} from './helpers/db.js';

let app: FastifyInstance;
let telegram: TelegramFalso;
const URL_APP = 'https://chamados.exemplo';

beforeAll(async () => {
  ({ app } = await criarAppTeste());
});
afterAll(async () => {
  await app.close();
  await encerrarConexoes();
});
beforeEach(async () => {
  await limparBanco();
  telegram = new TelegramFalso();
});

const rodar = (agora: Date) =>
  executarTarefas({ db: sistema.db, telegram, appUrl: URL_APP, maxTentativas: 5 }, agora);

const minutos = (n: number) => n * 60_000;

async function criticoSemResponsavel(abertoEm: Date) {
  const c = await criarCliente('Hospital Exemplo');
  return criarChamado(c, {
    urgenciaDeclarada: 'critica',
    abertoEm,
    prazoPrimeiroAtendimento: new Date(abertoEm.getTime() + minutos(60)),
    prazoResolucao: new Date(abertoEm.getTime() + minutos(240)),
  });
}

const eventosDo = (id: string) =>
  owner.db.select().from(chamadoEventos).where(eq(chamadoEventos.chamadoId, id));

describe('escalation without assignee (criterion 10)', () => {
  it('a critical ticket without assignee for 10 minutes is escalated to the gestor', async () => {
    const gestor = await criarUsuario({ perfis: ['gestor'] });
    const abertoEm = new Date();
    const ch = await criticoSemResponsavel(abertoEm);

    await rodar(new Date(abertoEm.getTime() + minutos(9)));
    expect((await eventosDo(ch.id)).map((e) => e.tipo)).not.toContain('escalonado');

    await rodar(new Date(abertoEm.getTime() + minutos(10)));
    const ev = (await eventosDo(ch.id)).filter((e) => e.tipo === 'escalonado');
    expect(ev).toHaveLength(1);
    expect(ev[0]?.autorId).toBeNull();
    const painel = await owner.db
      .select()
      .from(notificacoes)
      .where(
        and(eq(notificacoes.destinatarioId, gestor.id), eq(notificacoes.tipo, 'escalonamento')),
      );
    expect(painel).toHaveLength(1);
    expect(telegram.mensagens.some((m) => m.startsWith('⬆️ Escalonado ao gestor'))).toBe(true);

    // Runs again: no duplicate escalation.
    await rodar(new Date(abertoEm.getTime() + minutos(11)));
    expect((await eventosDo(ch.id)).filter((e) => e.tipo === 'escalonado')).toHaveLength(1);
  });
});

describe('SLA alerts', () => {
  it('first response: alert at 80%, overdue at 100%, nothing once someone acted', async () => {
    await criarUsuario({ perfis: ['gestor'] });
    const abertoEm = new Date();
    const ch = await criticoSemResponsavel(abertoEm);
    await rodar(new Date(abertoEm.getTime() + minutos(48)));
    expect(
      (await eventosDo(ch.id)).map((e) => [e.tipo, (e.dados as { fase?: string } | null)?.fase]),
    ).toEqual(expect.arrayContaining([['sla_alerta', 'primeiro_atendimento']]));
    await rodar(new Date(abertoEm.getTime() + minutos(60)));
    expect((await eventosDo(ch.id)).map((e) => e.tipo)).toContain('sla_estourado');

    const atendido = await criticoSemResponsavel(abertoEm);
    await owner.db
      .update(chamados)
      .set({ primeiroAtendimentoEm: abertoEm })
      .where(eq(chamados.id, atendido.id));
    await rodar(new Date(abertoEm.getTime() + minutos(60)));
    const tipos = (await eventosDo(atendido.id)).map(
      (e) => (e.dados as { fase?: string } | null)?.fase,
    );
    expect(tipos).not.toContain('primeiro_atendimento');
  });

  it('resolution is not alerted while the ticket is paused', async () => {
    const abertoEm = new Date();
    const ch = await criticoSemResponsavel(abertoEm);
    await owner.db
      .update(chamados)
      .set({ primeiroAtendimentoEm: abertoEm, status: 'aguardando_peca' })
      .where(eq(chamados.id, ch.id));
    await rodar(new Date(abertoEm.getTime() + minutos(300)));
    const fases = (await eventosDo(ch.id)).map((e) => (e.dados as { fase?: string } | null)?.fase);
    expect(fases).not.toContain('resolucao');
  });
});

describe('auto-close (criterion 8)', () => {
  it('resolved Friday 17:00 without confirmation closes Wednesday 11:30', async () => {
    const c = await criarCliente();
    const resolvidoEm = instanteLocal('2026-05-08', '17:00');
    const ch = await criarChamado(c);
    // Same deadline the API computes on resolution (24 business hours).
    const { carregarCalendario, prazoDeConfirmacao } = await import('../src/chamados/sla.js');
    const prazo = prazoDeConfirmacao(resolvidoEm, await carregarCalendario(owner.db));
    expect(prazo).toEqual(instanteLocal('2026-05-13', '11:30'));
    await owner.db
      .update(chamados)
      .set({ status: 'resolvido', resolvidoEm, prazoConfirmacao: prazo })
      .where(eq(chamados.id, ch.id));

    await rodar(instanteLocal('2026-05-13', '11:29'));
    expect((await owner.db.select().from(chamados).where(eq(chamados.id, ch.id)))[0]?.status).toBe(
      'resolvido',
    );
    await rodar(instanteLocal('2026-05-13', '11:30'));
    const [fechado] = await owner.db.select().from(chamados).where(eq(chamados.id, ch.id));
    expect(fechado?.status).toBe('fechado');
    expect((await eventosDo(ch.id)).map((e) => e.tipo)).toContain('fechado_automaticamente');
  });
});

describe('Telegram', () => {
  it('message has only number, customer, urgency, title and link (criterion 19)', async () => {
    const c = await criarCliente('Advocacia Exemplo');
    const ch = await criarChamado(c, {
      titulo: 'Impressora parada',
      descricao: 'Senha do Wi-Fi: segredo123. CPF 123.456.789-00 do Dr. Fulano.',
      urgenciaDeclarada: 'alta',
    });
    await owner.db.insert(notificacoes).values({
      canal: 'telegram',
      tipo: 'chamado_novo',
      referenciaId: ch.id,
      clienteId: c.id,
      proximaTentativaEm: new Date(),
    });
    await rodar(new Date());
    expect(telegram.mensagens).toHaveLength(1);
    const msg = telegram.mensagens[0]!;
    expect(msg.split('\n')).toEqual([
      'Chamado novo',
      `${c.codigoCliente}-${ch.numero} · Advocacia Exemplo`,
      'Urgência: Alto',
      'Título: Impressora parada',
      `${URL_APP}/chamados/${ch.id}`,
    ]);
    for (const proibido of ['segredo123', '123.456.789-00', 'Fulano', 'Senha']) {
      expect(msg).not.toContain(proibido);
    }
  });

  it('a failed delivery is recorded and retried with growing delay, never lost (criterion 20)', async () => {
    const c = await criarCliente();
    const ch = await criarChamado(c);
    const t0 = new Date();
    const [n] = await owner.db
      .insert(notificacoes)
      .values({
        canal: 'telegram',
        tipo: 'chamado_novo',
        referenciaId: ch.id,
        clienteId: c.id,
        proximaTentativaEm: t0,
      })
      .returning();
    telegram.falharProximas = 2;

    await rodar(t0);
    let [estado] = await owner.db.select().from(notificacoes).where(eq(notificacoes.id, n!.id));
    expect(estado).toMatchObject({ status: 'pendente', tentativas: 1 });
    expect(estado?.proximaTentativaEm).toEqual(new Date(t0.getTime() + minutos(1)));

    await rodar(new Date(t0.getTime() + minutos(1)));
    [estado] = await owner.db.select().from(notificacoes).where(eq(notificacoes.id, n!.id));
    expect(estado?.proximaTentativaEm).toEqual(new Date(t0.getTime() + minutos(3)));

    await rodar(new Date(t0.getTime() + minutos(2))); // too early: not retried
    await rodar(new Date(t0.getTime() + minutos(3)));
    [estado] = await owner.db.select().from(notificacoes).where(eq(notificacoes.id, n!.id));
    expect(estado).toMatchObject({ status: 'enviada', tentativas: 3 });
    const envios = await owner.db
      .select()
      .from(notificacaoEnvios)
      .where(eq(notificacaoEnvios.notificacaoId, n!.id));
    expect(envios.map((e) => [e.sucesso, e.erro])).toEqual([
      [false, 'http_502'],
      [false, 'http_502'],
      [true, null],
    ]);
    expect(telegram.mensagens).toHaveLength(1);
  });

  it('after the attempt limit it fails for good and shows in the managers panel', async () => {
    const c = await criarCliente();
    const ch = await criarChamado(c);
    const t0 = new Date();
    await owner.db
      .insert(notificacoes)
      .values({
        canal: 'telegram',
        tipo: 'chamado_critico',
        referenciaId: ch.id,
        clienteId: c.id,
        proximaTentativaEm: t0,
      });
    telegram.falharProximas = 99;
    for (const m of [0, 1, 3, 7, 15]) await rodar(new Date(t0.getTime() + minutos(m)));
    const [n] = await owner.db
      .select()
      .from(notificacoes)
      .where(eq(notificacoes.referenciaId, ch.id));
    expect(n).toMatchObject({ status: 'falhou', tentativas: 5 });
    const { cookies } = await usuarioLogado(app, { perfis: ['gestor'] });
    const painel = (await get(app, '/api/notificacoes', cookies)).json();
    expect(painel.map((x: { status: string; canal: string }) => [x.canal, x.status])).toEqual([
      ['telegram', 'falhou'],
    ]);
    const tec = await usuarioLogado(app, { perfis: ['tecnico'] });
    expect((await get(app, '/api/notificacoes', tec.cookies)).json()).toEqual([]);
  });
});
