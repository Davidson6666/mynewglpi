// MANDATORY isolation tests for the customer portal API (docs/etapa-4.md, step 7):
// list, detail and home. Same rules as step 4, now through the real routes.
//  - common user: only the tickets they opened;
//  - customer manager: the tickets of the units released to them;
//  - unit not released, other customer, colleague's ticket: 404 by id, like a missing ticket;
//  - internal comments (and everything internal) never reach the customer.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditoria,
  chamadoComentarios,
  chamadoEventos,
  chamados,
  sessoesRemotas,
  unidades,
  usuarios,
  visitas,
} from '../src/db/schema.js';
import { criarAppTeste, get, usuarioLogado, type AppTeste } from './helpers/app.js';
import {
  criarChamado,
  criarCliente,
  criarMaquina,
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
beforeEach(limparBanco);

const NAO_ENCONTRADO = { mensagem: 'Não encontramos o que você procurou.' };
const SEGREDO_COMENTARIO = 'SENHA-DO-ROTEADOR-ANOTADA-PELO-TECNICO';
const SEGREDO_EVENTO = 'MOTIVO-INTERNO-DE-ESCALONAMENTO';
const ANYDESK = '987654321';

async function cenario() {
  const a = await criarCliente('Hospital A');
  const [u2] = await owner.db
    .insert(unidades)
    .values({ clienteId: a.id, nome: 'Filial sem acesso' })
    .returning();
  const b = await criarCliente('Advocacia B');
  const na1 = [{ clienteId: a.id, unidadeId: a.unidadeId }];
  const comum = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: na1,
  });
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
  const gestorB = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [b.id],
    unidades: [{ clienteId: b.id, unidadeId: b.unidadeId }],
    gestorCliente: true,
  });
  const tec = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] });
  await owner.db
    .update(usuarios)
    .set({ nome: 'Carlos Eduardo Silva' })
    .where(eq(usuarios.id, tec.usuario.id));

  const maquina = await criarMaquina(a, { anydeskId: ANYDESK });
  const proprio = await criarChamado(a, {
    solicitanteId: comum.usuario.id,
    responsavelId: tec.usuario.id,
    maquinaId: maquina.id,
    titulo: 'Sem internet no financeiro',
  });
  const doColega = await criarChamado(a, {
    solicitanteId: colega.usuario.id,
    titulo: 'Impressora',
  });
  const naOutraUnidade = await criarChamado(
    { id: a.id, unidadeId: u2!.id },
    { solicitanteId: comum.usuario.id, titulo: 'Chamado da filial' },
  );
  const semUnidadeDoColega = await criarChamado(a, {
    unidadeId: null,
    solicitanteId: colega.usuario.id,
    titulo: 'Sem unidade do colega',
  });
  const deB = await criarChamado(b, { titulo: 'Chamado do outro cliente' });

  // Internal material on the ticket of `comum`.
  await owner.db.insert(chamadoComentarios).values([
    {
      chamadoId: proprio.id,
      clienteId: a.id,
      autorId: tec.usuario.id,
      texto: SEGREDO_COMENTARIO,
      interno: true,
    },
    {
      chamadoId: proprio.id,
      clienteId: a.id,
      autorId: tec.usuario.id,
      texto: 'Estamos verificando',
      interno: false,
    },
  ]);
  for (const tipo of [
    'assumido',
    'atribuido',
    'sla_alerta',
    'escalonado',
    'urgencia_alterada',
    'sessao_iniciada',
    'correcao',
  ] as const) {
    await owner.db.insert(chamadoEventos).values({
      chamadoId: proprio.id,
      clienteId: a.id,
      tipo,
      dados: { motivo: SEGREDO_EVENTO, responsavel_id: tec.usuario.id },
    });
  }
  await owner.db.insert(chamadoEventos).values({
    chamadoId: proprio.id,
    clienteId: a.id,
    tipo: 'reaberto',
    dados: { motivo: SEGREDO_EVENTO },
  });
  await owner.db.insert(sessoesRemotas).values({
    chamadoId: proprio.id,
    maquinaId: maquina.id,
    tecnicoId: tec.usuario.id,
    clienteId: a.id,
    modo: 'com_confirmacao',
  });
  return {
    a,
    b,
    u2: u2!.id,
    comum,
    colega,
    gestor,
    gestorB,
    tec,
    proprio,
    doColega,
    naOutraUnidade,
    semUnidadeDoColega,
    deB,
  };
}

const ids = (corpo: { id: string }[]) => corpo.map((c) => c.id).sort();

describe('list and home: who sees what', () => {
  it('a common user sees only the tickets they opened', async () => {
    const c = await cenario();
    const lista = (await get(t.app, '/api/portal/chamados', c.comum.cookies)).json();
    // The ticket of the unit that was not released is hidden even from who opened it.
    expect(ids(lista)).toEqual([c.proprio.id]);
    const inicio = (await get(t.app, '/api/portal/inicio', c.comum.cookies)).json();
    expect(ids([...inicio.precisaDeAcao, ...inicio.emAndamento])).toEqual([c.proprio.id]);
  });

  it('the customer manager sees the tickets of the released units, and nothing else', async () => {
    const c = await cenario();
    const lista = (await get(t.app, '/api/portal/chamados', c.gestor.cookies)).json();
    expect(ids(lista)).toEqual([c.proprio.id, c.doColega.id].sort());
    // Not the unit that was not released, not the colleague's ticket without a unit, not another customer.
    for (const invisivel of [c.naOutraUnidade, c.semUnidadeDoColega, c.deB]) {
      expect(ids(lista)).not.toContain(invisivel.id);
    }
  });

  it('the manager of another customer sees only that customer', async () => {
    const c = await cenario();
    const lista = (await get(t.app, '/api/portal/chamados', c.gestorB.cookies)).json();
    expect(ids(lista)).toEqual([c.deB.id]);
  });

  it('closed tickets appear only when asked', async () => {
    const c = await cenario();
    await owner.db
      .update(chamados)
      .set({ status: 'resolvido' })
      .where(eq(chamados.id, c.doColega.id));
    await owner.db
      .update(chamados)
      .set({ status: 'fechado', fechadoEm: new Date() })
      .where(eq(chamados.id, c.doColega.id));
    expect(ids((await get(t.app, '/api/portal/chamados', c.gestor.cookies)).json())).toEqual([
      c.proprio.id,
    ]);
    expect(
      ids((await get(t.app, '/api/portal/chamados?encerrados=true', c.gestor.cookies)).json()),
    ).toEqual([c.proprio.id, c.doColega.id].sort());
  });

  it('a deactivated customer user and the store team cannot use the portal API', async () => {
    const c = await cenario();
    for (const url of [
      '/api/portal/inicio',
      '/api/portal/chamados',
      `/api/portal/chamados/${c.proprio.id}`,
    ]) {
      expect((await get(t.app, url)).statusCode, url).toBe(401);
      expect((await get(t.app, url, c.tec.cookies)).statusCode, url).toBe(403);
      const admin = await usuarioLogado(t.app, { perfis: ['admin'] });
      expect((await get(t.app, url, admin.cookies)).statusCode, url).toBe(403);
    }
    await owner.db
      .update(usuarios)
      .set({ ativo: false })
      .where(eq(usuarios.id, c.comum.usuario.id));
    expect((await get(t.app, '/api/portal/chamados', c.comum.cookies)).statusCode).toBe(401);
  });
});

describe('detail by id: unit not released, other customer, colleague', () => {
  it('opens own tickets (common user) and the unit tickets (manager)', async () => {
    const c = await cenario();
    expect(
      (await get(t.app, `/api/portal/chamados/${c.proprio.id}`, c.comum.cookies)).statusCode,
    ).toBe(200);
    expect(
      (await get(t.app, `/api/portal/chamados/${c.doColega.id}`, c.gestor.cookies)).statusCode,
    ).toBe(200);
  });

  it('answers 404, identical to a missing ticket, for everything the user may not see', async () => {
    const c = await cenario();
    const inexistente = await get(
      t.app,
      '/api/portal/chamados/55555555-5555-4555-8555-555555555555',
      c.comum.cookies,
    );
    expect(inexistente.statusCode).toBe(404);
    const casos: [string, { id: string }][] = [
      ['common user, colleague ticket', c.doColega],
      ['common user, colleague ticket without unit', c.semUnidadeDoColega],
      ['common user, other customer', c.deB],
    ];
    for (const [nome, alvo] of casos) {
      const r = await get(t.app, `/api/portal/chamados/${alvo.id}`, c.comum.cookies);
      expect(r.statusCode, nome).toBe(404);
      expect(r.json(), nome).toEqual(NAO_ENCONTRADO);
      expect(r.body, nome).toBe(inexistente.body);
    }
    for (const [nome, alvo] of [
      ['manager, unit not released', c.naOutraUnidade],
      ['manager, colleague ticket without unit', c.semUnidadeDoColega],
      ['manager, other customer', c.deB],
    ] as const) {
      const r = await get(t.app, `/api/portal/chamados/${alvo.id}`, c.gestor.cookies);
      expect(r.statusCode, nome).toBe(404);
      expect(r.body, nome).toBe(inexistente.body);
    }
    // The common user does not get the unit ticket either: it was not released to them.
    expect(
      (await get(t.app, `/api/portal/chamados/${c.naOutraUnidade.id}`, c.comum.cookies)).statusCode,
    ).toBe(404);
  });

  it('audits the attempts on tickets that exist, never on ones that do not', async () => {
    const c = await cenario();
    await get(t.app, '/api/portal/chamados/55555555-5555-4555-8555-555555555555', c.comum.cookies);
    const antes = (await owner.db.select().from(auditoria)).filter(
      (x) => x.acao === 'acesso_negado',
    );
    expect(antes).toEqual([]);
    await get(t.app, `/api/portal/chamados/${c.doColega.id}`, c.comum.cookies);
    const depois = (await owner.db.select().from(auditoria)).filter(
      (x) => x.acao === 'acesso_negado',
    );
    expect(depois).toHaveLength(1);
    expect(depois[0]).toMatchObject({ usuarioId: c.comum.usuario.id, entidadeId: c.doColega.id });
  });
});

describe('nothing internal reaches the customer (mandatory)', () => {
  it('the team ticket API is closed to customers (it would show internal names and fields)', async () => {
    const c = await cenario();
    for (const quem of [c.comum, c.gestor]) {
      expect((await get(t.app, '/api/chamados', quem.cookies)).statusCode).toBe(404);
      expect((await get(t.app, `/api/chamados/${c.proprio.id}`, quem.cookies)).statusCode).toBe(
        404,
      );
    }
    // And it still works for the team.
    expect((await get(t.app, `/api/chamados/${c.proprio.id}`, c.tec.cookies)).statusCode).toBe(200);
  });

  async function respostas(
    c: Awaited<ReturnType<typeof cenario>>,
    quem: { cookies: Record<string, string> },
  ) {
    const urls = [
      '/api/portal/inicio',
      '/api/portal/chamados',
      '/api/portal/chamados?encerrados=true',
      `/api/portal/chamados/${c.proprio.id}`,
    ];
    const corpos: string[] = [];
    for (const url of urls) {
      const r = await get(t.app, url, quem.cookies);
      expect(r.statusCode, url).toBe(200);
      corpos.push(r.body);
    }
    return corpos;
  }

  it('an internal comment appears in no response: not in the list, the home or the detail', async () => {
    const c = await cenario();
    for (const quem of [c.comum, c.gestor]) {
      for (const corpo of await respostas(c, quem)) {
        expect(corpo).not.toContain(SEGREDO_COMENTARIO);
      }
    }
    const detalhe = (
      await get(t.app, `/api/portal/chamados/${c.proprio.id}`, c.comum.cookies)
    ).json();
    expect(detalhe.comentarios.map((x: { texto: string }) => x.texto)).toEqual([
      'Estamos verificando',
    ]);
    expect(JSON.stringify(detalhe)).not.toContain('interno');
  });

  it('internal events keep their data to themselves, and only customer events are in the timeline', async () => {
    const c = await cenario();
    for (const corpo of await respostas(c, c.comum)) expect(corpo).not.toContain(SEGREDO_EVENTO);
    const detalhe = (
      await get(t.app, `/api/portal/chamados/${c.proprio.id}`, c.comum.cookies)
    ).json();
    const textos = detalhe.linhaDoTempo.map((e: { texto: string }) => e.texto);
    expect(textos).toEqual(['Chamado aberto', 'Chamado reaberto']);
  });

  it('no AnyDesk ID, remote session, confirmed urgency, SLA deadline or technician id', async () => {
    const c = await cenario();
    const proibidos = [
      ANYDESK,
      'anydesk',
      'sessao',
      'sessoes',
      'urgenciaConfirmada',
      'prazoResolucao',
      'prazoPrimeiroAtendimento',
      'responsavelId',
      'tecnicoId',
      c.tec.usuario.id,
      c.tec.usuario.email,
    ];
    for (const corpo of await respostas(c, c.comum)) {
      const sem = corpo.replace(/"statusTexto":"[^"]*"/g, '');
      for (const p of proibidos) expect(sem.toLowerCase(), p).not.toContain(p.toLowerCase());
    }
  });

  it('no raw internal status name or field in any value or key of the portal responses', async () => {
    const c = await cenario();
    await owner.db.insert(visitas).values({
      chamadoId: c.proprio.id,
      clienteId: c.a.id,
      tecnicoId: c.tec.usuario.id,
      agendadaPara: new Date('2026-10-20T17:30:00Z'),
    });
    const chaves = new Set<string>();
    const valores = new Set<string>();
    const percorrer = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(percorrer);
      else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) {
          chaves.add(k);
          percorrer(x);
        }
      } else if (typeof v === 'string') valores.add(v);
    };
    for (const url of [
      '/api/portal/inicio',
      '/api/portal/chamados',
      `/api/portal/chamados/${c.proprio.id}`,
    ]) {
      percorrer((await get(t.app, url, c.comum.cookies)).json());
    }
    expect(chaves.has('status')).toBe(false);
    for (const interno of [
      'em_atendimento',
      'aguardando_cliente',
      'aguardando_peca',
      'visita_agendada',
      'resolvido',
      'fechado',
      'aberto',
    ]) {
      expect(valores.has(interno), interno).toBe(false);
    }
    const permitidas = new Set([
      'id',
      'numero',
      'titulo',
      'urgencia',
      'statusTexto',
      'precisaDeAcao',
      'encerrado',
      'tecnico',
      'unidade',
      'maquina',
      'abertoEm',
      'descricao',
      'resumoSolucao',
      'prazoConfirmacaoEm',
      'linhaDoTempo',
      'texto',
      'em',
      'comentarios',
      'autor',
      'daEquipe',
      'criadoEm',
      'emAndamento',
      'vazio',
      // Step 9 (reviewed): what the customer may do, the confirmation time left (computed by the
      // server) and the links between a ticket and its continuation.
      'diasUteisRestantes',
      'prazoConfirmacaoTexto',
      'acoes',
      'comentar',
      'confirmar',
      'reabrir',
      'origem',
      'continuacoes',
    ]);
    expect([...chaves].filter((k) => !permitidas.has(k))).toEqual([]);
  });
});
