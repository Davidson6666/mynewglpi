// Customer language in the portal API (docs/etapa-4.md, step 7): every one of the seven
// statuses is translated by the API itself; technicians are shown by first name only.
// Authorization and "nothing internal" are in portal-api.isolamento.test.ts.
import {
  STATUS_CHAMADO,
  formatarDataHoraCliente,
  primeiroNome,
  statusParaCliente,
  type StatusChamado,
} from '@glpi/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { chamadoComentarios, chamados, usuarios, visitas } from '../src/db/schema.js';
import { criarAppTeste, get, usuarioLogado, type AppTeste } from './helpers/app.js';
import { criarChamado, criarCliente, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});
beforeEach(limparBanco);

async function cenario(nomeTecnico: string | null = 'Carlos Eduardo Silva') {
  const c = await criarCliente('Hospital A');
  const cliente = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [c.id],
    unidades: [{ clienteId: c.id, unidadeId: c.unidadeId }],
  });
  const tec = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [c.id] });
  if (nomeTecnico) {
    await owner.db
      .update(usuarios)
      .set({ nome: nomeTecnico })
      .where(eq(usuarios.id, tec.usuario.id));
  }
  const ch = await criarChamado(c, {
    solicitanteId: cliente.usuario.id,
    responsavelId: nomeTecnico ? tec.usuario.id : null,
  });
  return { c, cliente, tec, ch };
}

const detalhe = async (cookies: Record<string, string>, id: string) =>
  (await get(t.app, `/api/portal/chamados/${id}`, cookies)).json();

const VISITA = new Date('2026-10-20T17:30:00Z'); // 14:30 in Brasília

// What the customer must read for each internal status (docs/etapa-4.md).
const ESPERADO: Record<StatusChamado, { texto: string; acao: boolean }> = {
  aberto: { texto: 'Recebido, aguardando atendimento', acao: false },
  em_atendimento: { texto: 'Sendo atendido por Carlos', acao: false },
  aguardando_cliente: { texto: 'Precisamos de uma resposta sua', acao: true },
  aguardando_peca: { texto: 'Aguardando peça', acao: false },
  visita_agendada: { texto: 'Visita marcada para 20/10/2026 às 14:30', acao: false },
  resolvido: { texto: 'Resolvido. Confirme se está funcionando', acao: true },
  fechado: { texto: 'Encerrado', acao: false },
};

describe('the seven statuses, translated by the API', () => {
  it('has a translation for every internal status', () => {
    expect(Object.keys(ESPERADO).sort()).toEqual([...STATUS_CHAMADO].sort());
  });

  it('walks the whole life of a ticket; list, home and detail always carry the translated text', async () => {
    const { cliente, ch, c } = await cenario();
    await owner.db.insert(visitas).values({
      chamadoId: ch.id,
      clienteId: c.id,
      tecnicoId: ch.responsavelId!,
      agendadaPara: VISITA,
    });
    const caminho: StatusChamado[] = [
      'aberto',
      'em_atendimento',
      'aguardando_cliente',
      'aguardando_peca',
      'visita_agendada',
      'resolvido',
      'fechado',
    ];
    for (const status of caminho) {
      if (status !== 'aberto') {
        await owner.db
          .update(chamados)
          .set(
            status === 'fechado'
              ? { status, fechadoEm: new Date() }
              : status === 'resolvido'
                ? { status, resumoSolucao: 'Cabo trocado', resolvidoEm: new Date() }
                : { status },
          )
          .where(eq(chamados.id, ch.id));
      }
      const esperado = ESPERADO[status];
      const d = await detalhe(cliente.cookies, ch.id);
      expect(d.statusTexto, status).toBe(esperado.texto);
      expect(d.precisaDeAcao, status).toBe(esperado.acao);
      expect(d.encerrado, status).toBe(status === 'fechado');
      // The internal name is nowhere in the response, as a value or as a key.
      expect(d).not.toHaveProperty('status');
      expect(JSON.stringify(d), status).not.toMatch(new RegExp(`"${status}"`));

      const lista = (
        await get(t.app, '/api/portal/chamados?encerrados=true', cliente.cookies)
      ).json();
      expect(lista[0].statusTexto, status).toBe(esperado.texto);
      const inicio = (await get(t.app, '/api/portal/inicio', cliente.cookies)).json();
      const naTela = [...inicio.precisaDeAcao, ...inicio.emAndamento];
      if (status === 'fechado') expect(naTela).toEqual([]);
      else {
        expect(naTela[0].statusTexto, status).toBe(esperado.texto);
        expect(inicio.precisaDeAcao.length === 1, status).toBe(esperado.acao);
      }
    }
  });

  it('the shared translation matches what the API says (single source of truth)', () => {
    expect(statusParaCliente('em_atendimento', { tecnico: 'Carlos' })).toBe(
      'Sendo atendido por Carlos',
    );
    expect(statusParaCliente('em_atendimento')).toBe('Em atendimento');
    expect(
      statusParaCliente('visita_agendada', { visitaEm: formatarDataHoraCliente(VISITA) }),
    ).toBe(ESPERADO.visita_agendada.texto);
    expect(statusParaCliente('visita_agendada')).toBe('Visita marcada');
  });

  it('"em atendimento" without an assigned technician does not invent a name', async () => {
    const { cliente, ch } = await cenario(null);
    await owner.db.update(chamados).set({ status: 'em_atendimento' }).where(eq(chamados.id, ch.id));
    const d = await detalhe(cliente.cookies, ch.id);
    expect(d.statusTexto).toBe('Em atendimento');
    expect(d.tecnico).toBeNull();
  });

  it('a rescheduled visit shows the latest date', async () => {
    const { cliente, ch, c, tec } = await cenario();
    await owner.db
      .update(chamados)
      .set({ status: 'visita_agendada' })
      .where(eq(chamados.id, ch.id));
    for (const quando of ['2026-10-20T17:30:00Z', '2026-10-22T12:00:00Z']) {
      await owner.db.insert(visitas).values({
        chamadoId: ch.id,
        clienteId: c.id,
        tecnicoId: tec.usuario.id,
        agendadaPara: new Date(quando),
      });
    }
    expect((await detalhe(cliente.cookies, ch.id)).statusTexto).toBe(
      'Visita marcada para 22/10/2026 às 09:00',
    );
  });
});

describe('technician privacy: first name only', () => {
  it('shows "Carlos" and never the rest of the name, anywhere in the portal responses', async () => {
    const { cliente, ch, tec } = await cenario('Carlos Eduardo Silva');
    await owner.db.update(chamados).set({ status: 'em_atendimento' }).where(eq(chamados.id, ch.id));
    await owner.db.insert(chamadoComentarios).values({
      chamadoId: ch.id,
      clienteId: ch.clienteId,
      autorId: tec.usuario.id,
      texto: 'Estamos verificando',
      interno: false,
    });
    for (const url of [
      '/api/portal/inicio',
      '/api/portal/chamados',
      `/api/portal/chamados/${ch.id}`,
    ]) {
      const corpo = (await get(t.app, url, cliente.cookies)).body;
      expect(corpo, url).toContain('Carlos');
      for (const resto of ['Eduardo', 'Silva', 'Carlos Eduardo']) {
        expect(corpo, `${url} ${resto}`).not.toContain(resto);
      }
    }
    const d = await detalhe(cliente.cookies, ch.id);
    expect(d.tecnico).toBe('Carlos');
    expect(d.comentarios[0]).toMatchObject({ autor: 'Carlos', daEquipe: true });
  });

  it('first-name rule on odd names', () => {
    expect(primeiroNome('  Ana   Maria  ')).toBe('Ana');
    expect(primeiroNome('Madonna')).toBe('Madonna');
    expect(primeiroNome('')).toBeNull();
    expect(primeiroNome(null)).toBeNull();
  });

  it('the customer sees "Você" for own comments and the first name of colleagues', async () => {
    const { cliente, ch, c } = await cenario();
    const colega = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [c.id],
      unidades: [{ clienteId: c.id, unidadeId: c.unidadeId }],
      gestorCliente: true,
    });
    await owner.db
      .update(usuarios)
      .set({ nome: 'Marina Souza Lima' })
      .where(eq(usuarios.id, colega.usuario.id));
    await owner.db.insert(chamadoComentarios).values([
      {
        chamadoId: ch.id,
        clienteId: c.id,
        autorId: cliente.usuario.id,
        texto: 'Continua sem internet',
        interno: false,
      },
      {
        chamadoId: ch.id,
        clienteId: c.id,
        autorId: colega.usuario.id,
        texto: 'Aqui também',
        interno: false,
      },
    ]);
    const vistoPelaMarina = await detalhe(colega.cookies, ch.id);
    // The colleague's comment shows the first name; her own shows "Você".
    expect(vistoPelaMarina.comentarios.map((x: { autor: string }) => x.autor)).toEqual([
      'Usuário',
      'Você',
    ]);
  });
});

describe('detail content', () => {
  it('shows the solution summary and the confirmation deadline only when due', async () => {
    const { cliente, ch } = await cenario();
    expect(await detalhe(cliente.cookies, ch.id)).toMatchObject({
      resumoSolucao: null,
      prazoConfirmacaoEm: null,
    });
    await owner.db.update(chamados).set({ status: 'em_atendimento' }).where(eq(chamados.id, ch.id));
    const prazo = new Date('2026-10-22T20:00:00Z');
    await owner.db
      .update(chamados)
      .set({
        status: 'resolvido',
        resumoSolucao: 'Cabo trocado',
        resolvidoEm: new Date(),
        prazoConfirmacao: prazo,
      })
      .where(eq(chamados.id, ch.id));
    expect(await detalhe(cliente.cookies, ch.id)).toMatchObject({
      resumoSolucao: 'Cabo trocado',
      prazoConfirmacaoEm: prazo.toISOString(),
    });
    await owner.db
      .update(chamados)
      .set({ status: 'fechado', fechadoEm: new Date() })
      .where(eq(chamados.id, ch.id));
    expect(await detalhe(cliente.cookies, ch.id)).toMatchObject({
      resumoSolucao: 'Cabo trocado',
      prazoConfirmacaoEm: null,
    });
  });

  it('the timeline is in customer language, in order', async () => {
    const { cliente, ch } = await cenario();
    for (const status of ['em_atendimento', 'aguardando_cliente', 'resolvido'] as const) {
      await owner.db.update(chamados).set({ status }).where(eq(chamados.id, ch.id));
    }
    const d = await detalhe(cliente.cookies, ch.id);
    expect(d.linhaDoTempo.map((e: { texto: string }) => e.texto)).toEqual([
      'Chamado aberto',
      'Em atendimento',
      'Precisamos de uma resposta sua',
      'Resolvido. Confirme se está funcionando',
    ]);
    const datas = d.linhaDoTempo.map((e: { em: string }) => Date.parse(e.em));
    expect([...datas].sort((a, b) => a - b)).toEqual(datas);
  });

  it('shows the unit, the machine and the urgency the customer chose, in store words', async () => {
    const { cliente, ch } = await cenario();
    await owner.db
      .update(chamados)
      .set({ urgenciaDeclarada: 'critica', urgenciaConfirmada: 'baixa' })
      .where(eq(chamados.id, ch.id));
    const d = await detalhe(cliente.cookies, ch.id);
    expect(d.urgencia).toBe('Crítico');
    expect(d.unidade).toContain('Matriz');
    expect(d.numero).toMatch(/^T[0-9A-F]{8}-1$/);
  });

  it('home: "Nenhum chamado em aberto" state when there is nothing open', async () => {
    const { cliente, ch } = await cenario();
    await owner.db.update(chamados).set({ status: 'resolvido' }).where(eq(chamados.id, ch.id));
    await owner.db
      .update(chamados)
      .set({ status: 'fechado', fechadoEm: new Date() })
      .where(eq(chamados.id, ch.id));
    expect(await (await get(t.app, '/api/portal/inicio', cliente.cookies)).json()).toEqual({
      precisaDeAcao: [],
      emAndamento: [],
      vazio: true,
    });
  });

  it('home: open tickets without an assignee are listed as "Em andamento" too', async () => {
    const { cliente } = await cenario(null);
    const inicio = (await get(t.app, '/api/portal/inicio', cliente.cookies)).json();
    expect(inicio.vazio).toBe(false);
    expect(inicio.emAndamento[0]).toMatchObject({
      statusTexto: 'Recebido, aguardando atendimento',
      tecnico: null,
    });
  });
});
