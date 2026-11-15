// Diagnosis through the API (2026-11-15; docs/superpowers/specs/2026-11-15-diagnostico-e-logs-design.md): the agent sends fixed codes; the team
// reads them with the recipe (cause and steps), by machine and for the portfolio; a code shown by the installer opens its recipe.
// Team only, inside the portfolio; reading the events of a customer is audited.
import type { EventoDeDiagnostico, RespostaDoCodigoDeInstalacao, Receita } from '@glpi/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgenteFalso, gerarCodigo } from './helpers/agente-falso.js';
import {
  criarAppTeste,
  get,
  post,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste({
    config: { LIMITE_PUBLICO_POR_MIN: 5000, LIMITE_AGENTE_POR_MIN: 5000 },
  });
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let gestor: Cookies;
let tecnicoA: Cookies;
let tecnicoB: Cookies;
let portal: Cookies;
let maquinaA: Awaited<ReturnType<typeof criarMaquina>>;
let maquinaB: Awaited<ReturnType<typeof criarMaquina>>;
let agenteA: AgenteFalso;
let agenteB: AgenteFalso;

const agoraMenos = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  tecnicoA = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
  tecnicoB = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [b.id] })).cookies;
  portal = (await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [a.id] })).cookies;
  maquinaA = await criarMaquina(a, { nome: 'PC-A' });
  maquinaB = await criarMaquina(b, { nome: 'PC-B' });
  agenteA = new AgenteFalso(t.app, '1'.padStart(64, '0'));
  agenteB = new AgenteFalso(t.app, '2'.padStart(64, '0'));
  await agenteA.registrarOuFalhar(await gerarCodigo(t.app, gestor, maquinaA.id));
  await agenteB.registrarOuFalhar(await gerarCodigo(t.app, gestor, maquinaB.id));
});

const auditorias = async () =>
  (
    await owner.pool.query(
      `select usuario_id, cliente_id, entidade from auditoria where acao = 'diagnostico_consultado'`,
    )
  ).rows as { usuario_id: string; cliente_id: string | null; entidade: string }[];

describe('o agente manda eventos', () => {
  it('grava os eventos do próprio agente e devolve quantos entraram', async () => {
    const r = await agenteA.eventos({
      eventos: [
        { codigo: 'COLETA_WMI_INDISPONIVEL', ocorridoEm: agoraMenos(5) },
        { codigo: 'SERVIDOR_INACESSIVEL', ocorridoEm: agoraMenos(3) },
      ],
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({ gravados: 2, recusados: 0 });
  });

  it('recusa o que o contrato não aceita: código desconhecido, código do servidor, campo de texto, lote vazio ou grande demais', async () => {
    const ok = { codigo: 'COLETA_FALHOU', ocorridoEm: agoraMenos(1) };
    for (const ruim of [
      { eventos: [{ ...ok, codigo: 'QUALQUER_COISA' }] },
      { eventos: [{ ...ok, codigo: 'MAQUINA_AGUARDA_APROVACAO' }] },
      { eventos: [{ ...ok, mensagem: 'C:\\Users\\maria' }] },
      { eventos: [] },
      { eventos: Array.from({ length: 101 }, () => ok) },
      {},
    ]) {
      expect((await agenteA.eventos(ruim)).statusCode, JSON.stringify(ruim).slice(0, 60)).toBe(400);
    }
  });

  it('sem credencial do agente, 401; um usuário da equipe não manda evento pela rota do agente', async () => {
    const corpo = { eventos: [{ codigo: 'COLETA_FALHOU', ocorridoEm: agoraMenos(1) }] };
    expect(
      (await t.app.inject({ method: 'POST', url: '/api/agente/eventos', payload: corpo }))
        .statusCode,
    ).toBe(401);
    expect((await post(t.app, '/api/agente/eventos', corpo, gestor)).statusCode).toBe(401);
  });

  it('o evento do agente de A nunca aparece na máquina de B', async () => {
    await agenteA.eventos({ eventos: [{ codigo: 'COLETA_FALHOU', ocorridoEm: agoraMenos(1) }] });
    const emB = (await get(t.app, `/api/maquinas/${maquinaB.id}/diagnostico`, gestor)).json<
      EventoDeDiagnostico[]
    >();
    expect(emB).toEqual([]);
    const emA = (await get(t.app, `/api/maquinas/${maquinaA.id}/diagnostico`, gestor)).json<
      EventoDeDiagnostico[]
    >();
    expect(emA).toHaveLength(1);
  });
});

describe('a equipe lê os eventos com a receita', () => {
  beforeEach(async () => {
    await agenteA.eventos({
      eventos: [
        { codigo: 'COLETA_WMI_INDISPONIVEL', ocorridoEm: agoraMenos(10) },
        { codigo: 'SERVIDOR_INACESSIVEL', ocorridoEm: agoraMenos(2) },
      ],
    });
    await agenteB.eventos({ eventos: [{ codigo: 'COLETA_FALHOU', ocorridoEm: agoraMenos(1) }] });
  });

  it('por máquina: o mais novo primeiro, com nível e título da receita; a leitura fica na auditoria', async () => {
    const r = await get(t.app, `/api/maquinas/${maquinaA.id}/diagnostico`, tecnicoA);
    expect(r.statusCode, r.body).toBe(200);
    const l = r.json<EventoDeDiagnostico[]>();
    expect(l.map((e) => e.codigo)).toEqual(['SERVIDOR_INACESSIVEL', 'COLETA_WMI_INDISPONIVEL']);
    expect(l[0]).toMatchObject({
      nivel: 'aviso',
      maquina: 'PC-A',
      cliente: 'Hospital A',
      temReceita: true,
    });
    expect(l[0]!.titulo).toMatch(/servidor/i);
    const aud = await auditorias();
    expect(aud).toHaveLength(1);
    expect(aud[0]).toMatchObject({ cliente_id: a.id, entidade: 'maquinas' });
  });

  it('da carteira: o técnico vê só os clientes dele; o gestor vê todos; filtra por cliente e por código', async () => {
    const doTecnico = (await get(t.app, '/api/diagnostico/eventos', tecnicoA)).json<
      EventoDeDiagnostico[]
    >();
    expect(new Set(doTecnico.map((e) => e.clienteId))).toEqual(new Set([a.id]));
    const doGestor = (await get(t.app, '/api/diagnostico/eventos', gestor)).json<
      EventoDeDiagnostico[]
    >();
    expect(doGestor).toHaveLength(3);
    const soB = (await get(t.app, `/api/diagnostico/eventos?clienteId=${b.id}`, gestor)).json<
      EventoDeDiagnostico[]
    >();
    expect(soB.map((e) => e.codigo)).toEqual(['COLETA_FALHOU']);
    const soWmi = (
      await get(t.app, '/api/diagnostico/eventos?codigo=COLETA_WMI_INDISPONIVEL', gestor)
    ).json<EventoDeDiagnostico[]>();
    expect(soWmi.map((e) => e.codigo)).toEqual(['COLETA_WMI_INDISPONIVEL']);
    expect((await get(t.app, '/api/diagnostico/eventos?codigo=minusculo', gestor)).statusCode).toBe(
      400,
    );
    expect((await get(t.app, '/api/diagnostico/eventos?dias=99', gestor)).statusCode).toBe(400);
  });

  it('o técnico de B nem enxerga a máquina de A: 404; o portal fica de fora', async () => {
    expect(
      (await get(t.app, `/api/maquinas/${maquinaA.id}/diagnostico`, tecnicoB)).statusCode,
    ).toBe(404);
    expect((await get(t.app, `/api/maquinas/${maquinaA.id}/diagnostico`, portal)).statusCode).toBe(
      404,
    );
    expect((await get(t.app, '/api/diagnostico/eventos', portal)).statusCode).toBe(404);
    expect((await get(t.app, `/api/maquinas/${maquinaA.id}/diagnostico`)).statusCode).toBe(401);
  });
});

describe('as receitas', () => {
  it('por código de evento: causa, passos e se foi validada', async () => {
    const r = await get(t.app, '/api/diagnostico/codigos/COLETA_WMI_INDISPONIVEL', tecnicoA);
    expect(r.statusCode).toBe(200);
    const rec = r.json<Receita>();
    expect(rec.passos.length).toBeGreaterThan(2);
    expect(rec.validada).toBe(true);
    expect((await get(t.app, '/api/diagnostico/codigos/NAO_EXISTE', tecnicoA)).statusCode).toBe(
      404,
    );
    expect(
      (await get(t.app, '/api/diagnostico/codigos/COLETA_WMI_INDISPONIVEL', portal)).statusCode,
    ).toBe(404);
  });

  it('o código que o instalador mostra abre a receita do passo e explica o número do Windows', async () => {
    const r = await post(
      t.app,
      '/api/diagnostico/codigo-de-instalacao',
      { codigo: ' Gravar_Endereco-5 ' },
      tecnicoA,
    );
    expect(r.statusCode, r.body).toBe(200);
    const corpo = r.json<RespostaDoCodigoDeInstalacao>();
    expect(corpo.receita.codigo).toBe('gravar_endereco');
    expect(corpo.erroDoWindows).toMatch(/acesso negado/i);
    const semNumero = await post(
      t.app,
      '/api/diagnostico/codigo-de-instalacao',
      { codigo: 'copiar' },
      tecnicoA,
    );
    expect(semNumero.json<RespostaDoCodigoDeInstalacao>().erroDoWindows).toBeNull();
  });

  it('código que não é do instalador: 400 com frase clara; o portal fica de fora', async () => {
    const r = await post(
      t.app,
      '/api/diagnostico/codigo-de-instalacao',
      { codigo: '../../x' },
      tecnicoA,
    );
    expect(r.statusCode).toBe(400);
    expect(r.json().mensagem).toMatch(/código/i);
    expect(
      (await post(t.app, '/api/diagnostico/codigo-de-instalacao', { codigo: 'copiar' }, portal))
        .statusCode,
    ).toBe(404);
  });
});
