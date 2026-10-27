// Stage 6 (docs/etapa-6.md, "Painel do gestor"): the four numbers, the general queue by risk, the load per technician, the health of each
// customer, the pauses and the last hour. Everything is checked against a small set of tickets whose numbers are known.
import { HORARIOS_PADRAO, minutosDeResolucao, type PainelDoGestor } from '@glpi/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { carregarCalendario } from '../src/chamados/sla.js';
import { chamados, usuarios } from '../src/db/schema.js';
import { criarAppTeste, get, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import {
  criarChamado,
  criarCliente,
  criarUsuario,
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

const HORA = 3_600_000;
const antes = (ms: number) => new Date(Date.now() - ms);
const depois = (ms: number) => new Date(Date.now() + ms);

let gestor: Cookies;
beforeEach(async () => {
  await limparBanco();
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
});

async function tecnico(nome: string) {
  const u = await criarUsuario({ perfis: ['tecnico'] });
  await owner.db.update(usuarios).set({ nome }).where(eq(usuarios.id, u.id));
  return u;
}

async function painel(cookies: Cookies = gestor): Promise<PainelDoGestor> {
  const r = await get(t.app, '/api/painel/gestor', cookies);
  expect(r.statusCode).toBe(200);
  return r.json<PainelDoGestor>();
}

/** A ticket must be born "aberto" (a trigger insists); the status the case needs is set right after, like the screens do. */
async function chamadoCom(
  c: { id: string; unidadeId: string },
  extra: Parameters<typeof criarChamado>[1] = {},
) {
  const { status, ...resto } = extra;
  const ch = await criarChamado(c, resto);
  // Only valid steps are accepted (a trigger checks every move), so a ticket walks the way a person would.
  const caminho: string[] =
    status === 'resolvido'
      ? ['em_atendimento', 'resolvido']
      : status === 'fechado'
        ? ['em_atendimento', 'resolvido', 'fechado']
        : status && status !== 'aberto' && status !== 'em_atendimento'
          ? ['em_atendimento', status]
          : status === 'em_atendimento'
            ? ['em_atendimento']
            : [];
  for (const passo of caminho) {
    await owner.db
      .update(chamados)
      .set({ status: passo as typeof ch.status })
      .where(eq(chamados.id, ch.id));
  }
  return ch;
}

/** Moving a ticket to a waiting status opens its pause by itself (now): this says since when it has been waiting. */
async function pausaDesde(chamadoId: string, inicio: Date) {
  await owner.pool.query(`update pausas set inicio = $2 where chamado_id = $1 and fim is null`, [
    chamadoId,
    inicio,
  ]);
}

/** The known set: two customers, two technicians, seven tickets. */
async function cenario() {
  const a = await criarCliente('Hospital A');
  const b = await criarCliente('Advocacia B');
  const t1 = await tecnico('Tecnico Um');
  const t2 = await tecnico('Tecnico Dois');
  const base = { primeiroAtendimentoEm: antes(HORA), prazoResolucao: depois(8 * HORA) };
  // 1: critical, nobody took it, past the first-attendance deadline
  const c1 = await chamadoCom(a, {
    titulo: 'C1 critico sem dono',
    urgenciaDeclarada: 'critica',
    prazoPrimeiroAtendimento: antes(2 * HORA),
  });
  // 2: being attended, on time
  const c2 = await chamadoCom(a, {
    titulo: 'C2 em dia',
    status: 'em_atendimento',
    responsavelId: t1.id,
    ...base,
  });
  // 3: being attended, resolution deadline past (and it was reopened once)
  const c3 = await chamadoCom(a, {
    titulo: 'C3 atrasado',
    status: 'em_atendimento',
    responsavelId: t1.id,
    primeiroAtendimentoEm: antes(5 * HORA),
    prazoResolucao: antes(HORA),
    reaberturas: 1,
  });
  // 4: waiting for the customer for three days: the resolution clock is stopped
  const c4 = await chamadoCom(b, {
    titulo: 'C4 pausado',
    status: 'aguardando_cliente',
    responsavelId: t2.id,
    urgenciaDeclarada: 'baixa',
    primeiroAtendimentoEm: antes(80 * HORA),
    prazoResolucao: null,
  });
  await pausaDesde(c4.id, antes(72 * HORA));
  // 5: resolved today
  const c5 = await chamadoCom(b, {
    titulo: 'C5 resolvido hoje',
    status: 'resolvido',
    responsavelId: t2.id,
    abertoEm: antes(2 * HORA),
    primeiroAtendimentoEm: antes(HORA),
    prazoResolucao: null,
    resolvidoEm: new Date(),
  });
  // 6: closed long ago (45 days): counts nowhere
  await chamadoCom(b, {
    titulo: 'C6 fechado antigo',
    status: 'fechado',
    abertoEm: antes(45 * 24 * HORA),
    primeiroAtendimentoEm: antes(45 * 24 * HORA),
    prazoResolucao: null,
    resolvidoEm: antes(44 * 24 * HORA),
    fechadoEm: antes(40 * 24 * HORA),
  });
  // 7: high urgency, assigned, on time
  const c7 = await chamadoCom(a, {
    titulo: 'C7 alta com dono',
    urgenciaDeclarada: 'alta',
    responsavelId: t2.id,
    prazoPrimeiroAtendimento: depois(2 * HORA),
  });
  return { a, b, t1, t2, c1, c2, c3, c4, c5, c7 };
}

describe('os quatro números do topo', () => {
  it('conferem com o conjunto conhecido (abertos 6, sem responsável 1, atrasados 2, resolvidos no mês 1)', async () => {
    await cenario();
    const p = await painel();
    expect(p.indicadores).toEqual({
      abertos: 6,
      semResponsavel: 1,
      atrasados: 2,
      resolvidosNoMes: 1,
    });
  });

  it('um chamado em pausa nunca é atrasado na resolução, e um sem responsável já resolvido não conta como sem responsável', async () => {
    const x = await cenario();
    await owner.db.update(chamados).set({ responsavelId: null }).where(eq(chamados.id, x.c5.id));
    const p = await painel();
    expect(p.indicadores.semResponsavel).toBe(1);
    expect(p.indicadores.atrasados).toBe(2);
  });

  it('sem nenhum chamado, tudo é zero e as listas vêm vazias', async () => {
    const p = await painel();
    expect(p.indicadores).toEqual({
      abertos: 0,
      semResponsavel: 0,
      atrasados: 0,
      resolvidosNoMes: 0,
    });
    expect(p.filaGeral).toEqual([]);
    expect(p.saudePorCliente).toEqual([]);
    expect(p.pausas).toEqual([]);
    expect(p.atividadeRecente).toEqual([]);
  });
});

describe('a fila geral por risco', () => {
  it('põe o crítico sem responsável no topo, depois os atrasados, depois por urgência e idade; tira os resolvidos e fechados', async () => {
    const x = await cenario();
    const p = await painel();
    expect(p.filaGeral.map((l) => l.id)).toEqual([x.c1.id, x.c3.id, x.c7.id, x.c2.id, x.c4.id]);
    const topo = p.filaGeral[0]!;
    expect(topo).toMatchObject({
      urgencia: 'critica',
      responsavel: null,
      atrasado: true,
      codigoCliente: x.a.codigoCliente,
    });
    // Time without attention is in evidence for a ticket nobody attended, and absent for one already attended.
    expect(topo.minutosSemAtendimento).toBeGreaterThanOrEqual(0);
    expect(p.filaGeral.find((l) => l.id === x.c2.id)!.minutosSemAtendimento).toBeNull();
  });

  it('usa a urgência CONFIRMADA quando existe: um crítico declarado e rebaixado deixa de ir ao topo', async () => {
    const x = await cenario();
    await owner.db
      .update(chamados)
      .set({ urgenciaConfirmada: 'baixa' })
      .where(eq(chamados.id, x.c1.id));
    const p = await painel();
    expect(p.filaGeral[0]!.id).not.toBe(x.c1.id);
    expect(p.filaGeral.find((l) => l.id === x.c1.id)!.urgencia).toBe('baixa');
  });
});

describe('a carga por técnico', () => {
  it('conta só os chamados atribuídos a cada um (abertos, atrasados e resolvidos na semana)', async () => {
    await cenario();
    const p = await painel();
    expect(
      p.cargaPorTecnico.map((c) => [c.nome, c.abertos, c.atrasados, c.resolvidosNaSemana]),
    ).toEqual([
      ['Tecnico Dois', 2, 0, 1],
      ['Tecnico Um', 2, 1, 0],
    ]);
  });

  it('um técnico sem nenhum chamado aparece com zeros, e um usuário que não é técnico e não tem chamado não aparece', async () => {
    await cenario();
    await tecnico('Tecnico Tres');
    const p = await painel();
    const tres = p.cargaPorTecnico.find((c) => c.nome === 'Tecnico Tres');
    expect(tres).toMatchObject({ abertos: 0, atrasados: 0, resolvidosNaSemana: 0 });
    expect(p.cargaPorTecnico.some((c) => c.nome === 'Usuário Teste')).toBe(false);
  });
});

describe('a saúde por cliente (no mês)', () => {
  it('conta o volume, as reaberturas e as urgências declaradas de cada cliente', async () => {
    const x = await cenario();
    const p = await painel();
    const a = p.saudePorCliente.find((s) => s.clienteId === x.a.id)!;
    expect(a).toMatchObject({
      chamadosNoMes: 4,
      resolvidosNoMes: 0,
      minutosMediosDeResolucao: null,
      reabertos: 1,
      urgenciasDeclaradas: { critica: 1, alta: 1, media: 2, baixa: 0 },
      destaqueCriticos: false,
    });
    const b = p.saudePorCliente.find((s) => s.clienteId === x.b.id)!;
    // Only two of the three tickets of B were opened this month (the 45-day-old one is out).
    expect(b).toMatchObject({ chamadosNoMes: 2, resolvidosNoMes: 1, reabertos: 0 });
    expect(p.saudePorCliente[0]!.clienteId).toBe(x.a.id);
  });

  it('o tempo médio de resolução é em horas de expediente e deixa de fora o tempo em pausa', async () => {
    const x = await cenario();
    const cal = await carregarCalendario(owner.db);
    expect(cal.horarios.length).toBe(HORARIOS_PADRAO.length);
    // The resolved ticket C5 has no pause here; give it one that covers the whole of its life: the time must drop to zero.
    const [c5] = await owner.db.select().from(chamados).where(eq(chamados.id, x.c5.id));
    const esperadoSemPausa = Math.round(
      minutosDeResolucao(c5!.abertoEm, c5!.resolvidoEm!, [], cal),
    );
    const p1 = await painel();
    expect(p1.saudePorCliente.find((s) => s.clienteId === x.b.id)!.minutosMediosDeResolucao).toBe(
      esperadoSemPausa,
    );
    await owner.pool.query(
      `insert into pausas (chamado_id, cliente_id, motivo, inicio, fim) values ($1, $2, 'aguardando_peca', $3, $4)`,
      [x.c5.id, x.b.id, antes(3 * HORA), new Date(Date.now() + 1000)],
    );
    const p2 = await painel();
    expect(p2.saudePorCliente.find((s) => s.clienteId === x.b.id)!.minutosMediosDeResolucao).toBe(
      0,
    );
  });

  it('um cliente que declara quase tudo como crítico aparece destacado, com a contagem', async () => {
    const c = await criarCliente('Cliente Alarmista');
    for (let i = 0; i < 5; i++) {
      await chamadoCom(c, {
        titulo: `Tudo urgente ${i}`,
        urgenciaDeclarada: i < 4 ? 'critica' : 'alta',
      });
    }
    const outro = await criarCliente('Cliente Calmo');
    for (let i = 0; i < 5; i++) await chamadoCom(outro, { titulo: `Rotina ${i}` });
    const p = await painel();
    const alarmista = p.saudePorCliente.find((s) => s.clienteId === c.id)!;
    expect(alarmista.destaqueCriticos).toBe(true);
    expect(alarmista.urgenciasDeclaradas.critica).toBe(4);
    expect(p.saudePorCliente.find((s) => s.clienteId === outro.id)!.destaqueCriticos).toBe(false);
  });
});

describe('as pausas e a atividade recente', () => {
  it('lista quem está esperando e há quanto tempo; acima do prazo (48 h) vem com alerta', async () => {
    const x = await cenario();
    const c8 = await chamadoCom(x.b, {
      titulo: 'C8 peça',
      status: 'aguardando_peca',
      responsavelId: x.t2.id,
      primeiroAtendimentoEm: antes(5 * HORA),
      prazoResolucao: null,
    });
    await pausaDesde(c8.id, antes(2 * HORA));
    const p = await painel();
    expect(p.pausaAlertaHoras).toBe(48);
    const longa = p.pausas.find((l) => l.id === x.c4.id)!;
    const curta = p.pausas.find((l) => l.id === c8.id)!;
    expect(longa.acimaDoPrazo).toBe(true);
    expect(longa.minutosParado).toBeGreaterThanOrEqual(72 * 60 - 1);
    expect(curta.acimaDoPrazo).toBe(false);
    expect(p.pausas[0]!.id).toBe(x.c4.id);
  });

  it('mostra só o que aconteceu na última hora, sem o conteúdo (nem comentário, nem descrição)', async () => {
    const x = await cenario();
    await owner.pool.query(
      `insert into chamado_eventos (chamado_id, cliente_id, tipo, autor_id, dados, criado_em)
       values ($1, $2, 'comentario', $3, '{"interno": true, "texto": "SEGREDO-DO-COMENTARIO"}', now() - interval '10 minutes'),
              ($1, $2, 'comentario', $3, '{"texto": "FORA-DA-HORA"}', now() - interval '3 hours')`,
      [x.c2.id, x.a.id, x.t1.id],
    );
    const p = await painel();
    const comentarios = p.atividadeRecente.filter((e) => e.tipo === 'comentario');
    expect(comentarios).toHaveLength(1);
    expect(comentarios[0]).toMatchObject({
      numero: x.c2.numero,
      codigoCliente: x.a.codigoCliente,
      autor: 'Tecnico Um',
    });
    // The openings and status changes of the set itself happened in the last hour too; the newest comes first.
    expect(p.atividadeRecente.some((e) => e.tipo === 'aberto')).toBe(true);
    const tempos = p.atividadeRecente.map((e) => Date.parse(e.em));
    expect(tempos).toEqual([...tempos].sort((m, n) => n - m));
    const texto = JSON.stringify(p);
    expect(texto).not.toMatch(/SEGREDO-DO-COMENTARIO|FORA-DA-HORA|Descrição de teste/);
  });
});

describe('os artigos para revisar', () => {
  it('lista, do mais antigo ao mais novo, os artigos sem revisão há mais de seis meses (e só esses), com o total e o responsável', async () => {
    const autor = await tecnico('Tecnico Autor');
    const inserir = (titulo: string, meses: number, extra = '') =>
      owner.pool.query(
        `insert into artigos (titulo, corpo, responsavel_id, criado_em, atualizado_em ${extra ? ', arquivado' : ''})
         values ($1, 'texto', $2, now() - ($3 || ' months')::interval, now() ${extra ? ', true' : ''})`,
        [titulo, autor.id, String(meses)],
      );
    await inserir('Muito antigo', 14);
    await inserir('Antigo', 8);
    await inserir('Recente', 2);
    await inserir('Antigo e arquivado', 20, 'arquivado');
    const p = await painel();
    expect(p.artigosParaRevisar.total).toBe(2);
    expect(p.artigosParaRevisar.itens.map((i) => i.titulo)).toEqual(['Muito antigo', 'Antigo']);
    expect(p.artigosParaRevisar.itens[0]).toMatchObject({ responsavel: 'Tecnico Autor' });
  });
});
