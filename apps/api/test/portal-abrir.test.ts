// Opening a ticket from the portal (docs/etapa-4.md, step 8): validation in the API for every
// field, the 20-per-hour limit enforced by the database, deadlines, the Telegram notice.
// Isolation (other unit, other customer) is in portal-abrir.isolamento.test.ts.
import {
  CATEGORIAS_PADRAO,
  LIMITES_CHAMADO_PORTAL,
  PRAZO_PRIMEIRO_ATENDIMENTO_TEXTO,
  URGENCIAS,
  type Urgencia,
} from '@glpi/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { executarTarefas } from '../src/chamados/tarefas.js';
import { TelegramFalso } from '../src/chamados/telegram.js';
import {
  auditoria,
  categorias,
  chamados,
  notificacoes,
  politicasSla,
  unidades,
  usuarios,
} from '../src/db/schema.js';
import { criarAppTeste, get, post, usuarioLogado, type AppTeste } from './helpers/app.js';
import {
  criarChamado,
  criarCliente,
  criarMaquina,
  criarSetor,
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

async function cenario() {
  const c = await criarCliente('Hospital A');
  const setor = await criarSetor(c, 'Financeiro');
  const maquina = await criarMaquina(c, { nome: 'FIN-01', setorId: setor.id });
  const u = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [c.id],
    unidades: [{ clienteId: c.id, unidadeId: c.unidadeId }],
  });
  return { c, setor, maquina, u };
}

const valido = {
  urgencia: 'alta',
  titulo: 'Sem internet no financeiro',
  descricao: 'A internet caiu hoje às 8h e ninguém do setor consegue acessar o sistema.',
};
const abrir = (cookies: Record<string, string>, corpo: Record<string, unknown>) =>
  post(t.app, '/api/portal/chamados', corpo, cookies);
const todos = () => owner.db.select().from(chamados);

describe('opening a ticket', () => {
  it('opens in the only released unit, in the customer name, with deadlines and an audit record', async () => {
    const { c, u } = await cenario();
    const r = await abrir(u.cookies, { ...valido, contatoRetorno: '(44) 99999-0000 ramal 12' });
    expect(r.statusCode).toBe(201);
    const corpo = r.json();
    expect(corpo).toMatchObject({
      urgencia: 'Alto',
      prazoPrimeiroAtendimento: PRAZO_PRIMEIRO_ATENDIMENTO_TEXTO.alta,
    });
    expect(corpo.numero).toMatch(/^T[0-9A-F]{8}-1$/);
    const [ch] = await todos();
    expect(ch).toMatchObject({
      clienteId: c.id,
      unidadeId: c.unidadeId,
      solicitanteId: u.usuario.id,
      solicitanteNome: 'Usuário Teste',
      status: 'aberto',
      urgenciaDeclarada: 'alta',
      urgenciaConfirmada: null,
      responsavelId: null,
      contatoRetorno: '(44) 99999-0000 ramal 12',
    });
    expect(ch?.prazoResolucao).not.toBeNull();
    const [reg] = (await owner.db.select().from(auditoria)).filter(
      (a) => a.acao === 'chamado_aberto',
    );
    expect(reg).toMatchObject({ usuarioId: u.usuario.id, entidadeId: ch?.id, clienteId: c.id });
    // It shows up in the customer's home, in the right block.
    const inicio = (await get(t.app, '/api/portal/inicio', u.cookies)).json();
    expect(inicio.emAndamento.map((x: { id: string }) => x.id)).toEqual([ch?.id]);
    expect(inicio.emAndamento[0].statusTexto).toBe('Recebido, aguardando atendimento');
  });

  it('a machine implies its unit and sector; the category and contact are optional', async () => {
    const { c, setor, maquina, u } = await cenario();
    const [categoria] = await owner.db
      .select()
      .from(categorias)
      .where(eq(categorias.nome, 'Internet'));
    const r = await abrir(u.cookies, {
      ...valido,
      maquinaId: maquina.id,
      categoriaId: categoria?.id,
    });
    expect(r.statusCode).toBe(201);
    const [ch] = await todos();
    expect(ch).toMatchObject({
      maquinaId: maquina.id,
      unidadeId: c.unidadeId,
      setorId: setor.id,
      categoriaId: categoria?.id,
      contatoRetorno: null,
    });
  });

  it('the confirmation carries the first-response time of the urgency chosen (criterion 18)', async () => {
    const { u } = await cenario();
    for (const urgencia of URGENCIAS) {
      const r = await abrir(u.cookies, { ...valido, urgencia });
      expect(r.statusCode, urgencia).toBe(201);
      expect(r.json().prazoPrimeiroAtendimento).toBe(PRAZO_PRIMEIRO_ATENDIMENTO_TEXTO[urgencia]);
    }
    expect(PRAZO_PRIMEIRO_ATENDIMENTO_TEXTO).toEqual({
      critica: '1 hora',
      alta: '4 horas',
      media: '8 horas',
      baixa: '24 horas',
    });
  });

  it('the first-response deadline is 1h, 4h, 8h or 24h of calendar time', async () => {
    const { u } = await cenario();
    const minutos: Record<Urgencia, number> = { critica: 60, alta: 240, media: 480, baixa: 1440 };
    for (const urgencia of URGENCIAS) {
      await abrir(u.cookies, { ...valido, urgencia });
    }
    for (const ch of await todos()) {
      const diff = (ch.prazoPrimeiroAtendimento.getTime() - ch.abertoEm.getTime()) / 60_000;
      expect(Math.round(diff), ch.urgenciaDeclarada).toBe(minutos[ch.urgenciaDeclarada]);
    }
  });

  it('uses the customer own SLA exception, never another customer', async () => {
    const { c, u } = await cenario();
    const outro = await criarCliente('Outro');
    await owner.db.insert(politicasSla).values([
      {
        clienteId: c.id,
        urgencia: 'alta',
        prazoRespostaMin: 30,
        prazoResolucaoMin: 600,
        resolucaoContagem: 'corrido',
      },
      {
        clienteId: outro.id,
        urgencia: 'alta',
        prazoRespostaMin: 5,
        prazoResolucaoMin: 60,
        resolucaoContagem: 'corrido',
      },
    ]);
    await abrir(u.cookies, valido);
    const [ch] = await todos();
    expect(
      Math.round((ch!.prazoPrimeiroAtendimento.getTime() - ch!.abertoEm.getTime()) / 60_000),
    ).toBe(30);
  });

  it('the customer cannot read the SLA tables directly, only deadlines come out', async () => {
    const { u } = await cenario();
    const { comoApp } = await import('./helpers/db.js');
    const { horariosExpediente, feriados } = await import('../src/db/schema.js');
    for (const tabela of [politicasSla, horariosExpediente, feriados]) {
      expect(await comoApp(u.usuario.id, (tx) => tx.select().from(tabela))).toEqual([]);
    }
  });
});

describe('validation in the API (the screen is not trusted)', () => {
  const recusado = async (corpo: Record<string, unknown>, cookies: Record<string, string>) => {
    const r = await abrir(cookies, corpo);
    expect(r.statusCode, JSON.stringify(corpo).slice(0, 80)).toBe(400);
    return r.json();
  };

  it('refuses an urgency outside the list', async () => {
    const { u } = await cenario();
    for (const urgencia of ['urgentissima', 'ALTA', '', null, 7, 'confirmada']) {
      const r = await recusado({ ...valido, urgencia }, u.cookies);
      expect(r.campos.urgencia).toBe('Escolha a urgência.');
    }
    expect(await todos()).toEqual([]);
  });

  it('refuses a title above 80 characters (and accepts exactly 80)', async () => {
    const { u } = await cenario();
    const r = await recusado(
      { ...valido, titulo: 'x'.repeat(LIMITES_CHAMADO_PORTAL.titulo + 1) },
      u.cookies,
    );
    expect(r.campos.titulo).toBe('O título pode ter até 80 caracteres.');
    expect((await abrir(u.cookies, { ...valido, titulo: 'x'.repeat(80) })).statusCode).toBe(201);
  });

  it('refuses a machine of another unit, even one that exists', async () => {
    const { c, u } = await cenario();
    const [u2] = await owner.db
      .insert(unidades)
      .values({ clienteId: c.id, nome: 'Filial' })
      .returning();
    const naFilial = await criarMaquina({ id: c.id, unidadeId: u2!.id }, { nome: 'FILIAL-01' });
    // Another released unit: the machine is visible, but it is not in the unit asked for.
    const { usuarioLogado: login } = await import('./helpers/app.js');
    const dois = await login(t.app, {
      perfis: ['cliente'],
      clientes: [c.id],
      unidades: [
        { clienteId: c.id, unidadeId: c.unidadeId },
        { clienteId: c.id, unidadeId: u2!.id },
      ],
    });
    const r = await recusado(
      { ...valido, unidadeId: c.unidadeId, maquinaId: naFilial.id },
      dois.cookies,
    );
    expect(r.campos.maquinaId).toBe('Escolha uma máquina da lista.');
    // And one that is not released to this user at all: same message.
    const r2 = await recusado({ ...valido, maquinaId: naFilial.id }, u.cookies);
    expect(r2.campos.maquinaId).toBe('Escolha uma máquina da lista.');
    expect(await todos()).toEqual([]);
  });

  it('refuses short or empty descriptions, long ones, and blank titles', async () => {
    const { u } = await cenario();
    for (const descricao of [
      '',
      '   ',
      'curta',
      'y'.repeat(LIMITES_CHAMADO_PORTAL.descricao + 1),
    ]) {
      await recusado({ ...valido, descricao }, u.cookies);
    }
    for (const titulo of ['', '  ', 'ab']) await recusado({ ...valido, titulo }, u.cookies);
    expect(await todos()).toEqual([]);
  });

  it('refuses every internal or foreign field instead of ignoring it', async () => {
    const { c, u } = await cenario();
    const tec = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [c.id] });
    for (const extra of [
      { status: 'fechado' },
      { responsavelId: tec.usuario.id },
      { urgenciaConfirmada: 'baixa' },
      { clienteId: c.id },
      { solicitanteId: tec.usuario.id },
      { prazoResolucao: '2030-01-01T00:00:00Z' },
      { reaberturas: 5 },
      { interno: true },
    ]) {
      await recusado({ ...valido, ...extra }, u.cookies);
    }
    expect(await todos()).toEqual([]);
  });

  it('refuses an unknown category and a contact with odd characters', async () => {
    const { u } = await cenario();
    expect(
      (
        await recusado(
          { ...valido, categoriaId: '77777777-7777-4777-8777-777777777777' },
          u.cookies,
        )
      ).campos.categoriaId,
    ).toBe('Escolha uma categoria da lista.');
    await recusado({ ...valido, categoriaId: 'nao-e-uuid' }, u.cookies);
    for (const contatoRetorno of ['<script>alert(1)</script>', 'x'.repeat(61), '123; DROP TABLE']) {
      await recusado({ ...valido, contatoRetorno }, u.cookies);
    }
  });

  it('asks for the unit when the user has several and picked no machine', async () => {
    const { c } = await cenario();
    const [u2] = await owner.db
      .insert(unidades)
      .values({ clienteId: c.id, nome: 'Filial' })
      .returning();
    const dois = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [c.id],
      unidades: [
        { clienteId: c.id, unidadeId: c.unidadeId },
        { clienteId: c.id, unidadeId: u2!.id },
      ],
    });
    const r = await recusado(valido, dois.cookies);
    expect(r.campos.unidadeId).toBe('Escolha uma unidade da lista.');
    expect((await abrir(dois.cookies, { ...valido, unidadeId: u2!.id })).statusCode).toBe(201);
  });

  it('a user with no released unit cannot open (and is told to talk to the store)', async () => {
    const c = await criarCliente('Hospital A');
    const semUnidade = await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [c.id] });
    const r = await abrir(semUnidade.cookies, valido);
    expect(r.statusCode).toBe(403);
    expect(r.json().mensagem).toContain('Fale com a loja');
  });

  it('a user without abrir_chamados cannot open', async () => {
    const c = await criarCliente('Hospital A');
    const so = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [c.id],
      unidades: [{ clienteId: c.id, unidadeId: c.unidadeId }],
      individuais: [{ permissao: 'abrir_chamados', concedida: false }],
    });
    expect((await abrir(so.cookies, valido)).statusCode).toBe(403);
  });
});

describe('20 tickets per hour per user, checked by the database (criterion 19)', () => {
  it('refuses the 21st through the API, with a clear message, and only for that user', async () => {
    const { c, u } = await cenario();
    for (let i = 0; i < 20; i++) {
      expect(
        (await abrir(u.cookies, { ...valido, titulo: `Chamado ${i}` })).statusCode,
        String(i),
      ).toBe(201);
    }
    const r = await abrir(u.cookies, valido);
    expect(r.statusCode).toBe(429);
    expect(r.json().mensagem).toContain('muitos chamados');
    expect(await todos()).toHaveLength(20);
    // Another user of the same customer is not affected.
    const outro = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [c.id],
      unidades: [{ clienteId: c.id, unidadeId: c.unidadeId }],
    });
    expect((await abrir(outro.cookies, valido)).statusCode).toBe(201);
    // Tickets older than one hour do not count.
    await owner.db
      .update(chamados)
      .set({ abertoEm: new Date(Date.now() - 2 * 3_600_000) })
      .where(eq(chamados.solicitanteId, u.usuario.id));
    expect((await abrir(u.cookies, valido)).statusCode).toBe(201);
  });

  it('concurrent requests cannot slip past the limit', async () => {
    const { u } = await cenario();
    const respostas = await Promise.all(
      Array.from({ length: 24 }, (_, i) =>
        abrir(u.cookies, { ...valido, titulo: `Paralelo ${i}` }),
      ),
    );
    expect(respostas.filter((r) => r.statusCode === 201)).toHaveLength(20);
    expect(respostas.filter((r) => r.statusCode === 429)).toHaveLength(4);
    expect(await todos()).toHaveLength(20);
  });
});

describe('Telegram notice (criterion 15)', () => {
  it('a critical ticket from a customer reaches the team group without the description', async () => {
    const { u } = await cenario();
    const segredo = 'DESCRICAO-SECRETA-DO-PROBLEMA-XYZ';
    const r = await abrir(u.cookies, {
      ...valido,
      urgencia: 'critica',
      titulo: 'Servidor fora do ar',
      descricao: `Ninguém consegue trabalhar. ${segredo}`,
    });
    expect(r.statusCode).toBe(201);
    const [n] = (await owner.db.select().from(notificacoes)).filter((x) => x.canal === 'telegram');
    expect(n).toMatchObject({ tipo: 'chamado_critico', status: 'pendente', destinatarioId: null });

    const telegram = new TelegramFalso();
    await executarTarefas(
      { db: sistema.db, telegram, appUrl: 'http://localhost:5173', maxTentativas: 5 },
      new Date(),
    );
    const mensagem = telegram.mensagens.find((m) => m.includes('Servidor fora do ar'));
    expect(mensagem).toBeDefined();
    expect(mensagem).toContain('Crítico');
    expect(mensagem).toContain('Hospital A');
    expect(mensagem).toMatch(/-1\b/);
    expect(mensagem).toContain(r.json().id);
    expect(mensagem).not.toContain(segredo);
    expect(mensagem).not.toContain('Ninguém consegue');
    expect(telegram.mensagens.join('\n')).not.toContain(segredo);
  });

  it('a normal ticket is announced as new, not as critical', async () => {
    const { u } = await cenario();
    await abrir(u.cookies, valido);
    const tipos = (await owner.db.select().from(notificacoes)).map((x) => x.tipo);
    expect(tipos).toEqual(['chamado_novo']);
  });
});

describe('form data and home blocks', () => {
  it('gives the form only released units, their machines (no technical data) and the categories', async () => {
    const { c, maquina, u } = await cenario();
    const r = await get(t.app, '/api/portal/formulario-chamado', u.cookies);
    expect(r.statusCode).toBe(200);
    const f = r.json();
    expect(f.unidades).toEqual([{ id: c.unidadeId, nome: expect.stringContaining('Matriz') }]);
    expect(f.maquinas).toEqual([
      { id: maquina.id, nome: 'FIN-01', setor: 'Financeiro', unidadeId: c.unidadeId, minha: false },
    ]);
    expect(f.categorias.map((x: { nome: string }) => x.nome).sort()).toEqual(
      [...CATEGORIAS_PADRAO].sort(),
    );
    expect(f.conta).toEqual({ nome: 'Usuário Teste', email: u.usuario.email });
    // Upload is off until a real scanner exists: the form must say so, not offer it.
    expect(f.anexos).toMatchObject({ ativo: false, arquivos: 5 });
    expect(r.body).not.toMatch(/anydesk|ipInterno|serial|patrimonio/i);
  });

  it('team users cannot use the customer form routes', async () => {
    const tec = await usuarioLogado(t.app, { perfis: ['tecnico'] });
    expect((await get(t.app, '/api/portal/formulario-chamado', tec.cookies)).statusCode).toBe(403);
    expect((await abrir(tec.cookies, valido)).statusCode).toBe(403);
  });

  it('each ticket is in ONE block of the home screen: action first, the rest after (no duplicates)', async () => {
    const { c, u } = await cenario();
    const status = [
      'aberto',
      'em_atendimento',
      'aguardando_cliente',
      'aguardando_peca',
      'visita_agendada',
      'resolvido',
      'fechado',
    ] as const;
    const tec = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [c.id] });
    await owner.db
      .update(usuarios)
      .set({ nome: 'Carlos Silva' })
      .where(eq(usuarios.id, tec.usuario.id));
    const ids: string[] = [];
    for (const s of status) {
      const ch = await criarChamado(c, {
        solicitanteId: u.usuario.id,
        titulo: `Chamado ${s}`,
        responsavelId: s === 'aberto' ? null : tec.usuario.id,
      });
      ids.push(ch.id);
      const caminho: Record<string, string[]> = {
        aberto: [],
        em_atendimento: ['em_atendimento'],
        aguardando_cliente: ['em_atendimento', 'aguardando_cliente'],
        aguardando_peca: ['em_atendimento', 'aguardando_peca'],
        visita_agendada: ['em_atendimento', 'visita_agendada'],
        resolvido: ['em_atendimento', 'resolvido'],
        fechado: ['em_atendimento', 'resolvido', 'fechado'],
      };
      for (const passo of caminho[s] ?? []) {
        await owner.db
          .update(chamados)
          .set(
            passo === 'fechado'
              ? { status: 'fechado', fechadoEm: new Date() }
              : { status: passo as 'em_atendimento' },
          )
          .where(eq(chamados.id, ch.id));
      }
    }
    const r = await get(t.app, '/api/portal/inicio', u.cookies);
    const inicio = r.json();
    const emAcao = inicio.precisaDeAcao.map((x: { id: string }) => x.id);
    const emAndamento = inicio.emAndamento.map((x: { id: string }) => x.id);
    // No ticket in two blocks, and the two blocks together are exactly the open tickets.
    expect(emAcao.filter((id: string) => emAndamento.includes(id))).toEqual([]);
    expect(new Set([...emAcao, ...emAndamento]).size).toBe(emAcao.length + emAndamento.length);
    expect([...emAcao, ...emAndamento].sort()).toEqual(ids.slice(0, 6).sort());
    // Action block: waiting for the customer or resolved. A new ticket without a technician
    // is "Em andamento".
    expect(inicio.precisaDeAcao.map((x: { statusTexto: string }) => x.statusTexto).sort()).toEqual([
      'Precisamos de uma resposta sua',
      'Resolvido. Confirme se está funcionando',
    ]);
    const semTecnico = inicio.emAndamento.find((x: { id: string }) => x.id === ids[0]);
    expect(semTecnico).toMatchObject({
      statusTexto: 'Recebido, aguardando atendimento',
      tecnico: null,
    });
    // "Precisa da sua ação" comes first in the answer.
    expect(Object.keys(inicio)).toEqual(['precisaDeAcao', 'emAndamento', 'vazio']);
  });
});
