// The backup status through the API (2026-11-14; docs/superpowers/specs/2026-11-14-status-de-backup-design.md): the team chooses what each
// customer and each machine must have, and the state of every machine is worked out from its latest inventory. Team only, inside the portfolio.
import type { BackupDoCliente, MaquinaNoBackup } from '@glpi/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgenteFalso, gerarCodigo, inventarioExemplo } from './helpers/agente-falso.js';
import {
  criarAppTeste,
  get,
  ORIGEM,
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
let semPermissao: Cookies;
let portal: Cookies;
let contador = 0;

const ler = (cliente: Cliente, cookies: Cookies) =>
  get(t.app, `/api/clientes/${cliente.id}/backup`, cookies);
const lista = async (cliente: Cliente, cookies: Cookies = gestor) =>
  (await ler(cliente, cookies)).json<BackupDoCliente>();
const escolher = (cookies: Cookies, url: string, corpo: object) =>
  t.app.inject({ method: 'PUT', url, payload: corpo, cookies, headers: { origin: ORIGEM } });
const doCliente = (cliente: Cliente, corpo: object, cookies: Cookies = gestor) =>
  escolher(cookies, `/api/clientes/${cliente.id}/backup`, corpo);
const daMaquina = (id: string, corpo: object, cookies: Cookies = gestor) =>
  escolher(cookies, `/api/maquinas/${id}/backup`, corpo);

/** A machine whose agent reported this inventory. */
async function maquinaComInventario(
  cliente: Cliente,
  nome: string,
  software: { nome: string }[] = [],
  servicos: { nome: string; estado: 'rodando' | 'parado' }[] = [],
  saude?: Record<string, unknown>,
) {
  const m = await criarMaquina(cliente, { nome });
  contador += 1;
  const agente = new AgenteFalso(t.app, contador.toString(16).padStart(64, '0'));
  await agente.registrarOuFalhar(await gerarCodigo(t.app, gestor, m.id));
  const base = inventarioExemplo();
  const r = await agente.inventario({
    ...base,
    maquina: { ...base.maquina, nome, numeroSerie: `SN-${contador}` },
    software: software.map((s) => ({ nome: s.nome, versao: '1.0', editor: null })),
    servicos,
    ...(saude ? { saude } : {}),
  });
  expect(r.statusCode, r.body).toBe(200);
  return m;
}
const estadoDe = (l: BackupDoCliente, nome: string) =>
  l.maquinas.find((m) => m.nome === nome) as MaquinaNoBackup;

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  tecnicoA = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
  tecnicoB = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [b.id] })).cookies;
  semPermissao = (
    await usuarioLogado(t.app, {
      perfis: ['tecnico'],
      carteira: [a.id],
      individuais: [{ permissao: 'editar_maquinas', concedida: false }],
    })
  ).cookies;
  portal = (await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [a.id] })).cookies;
});

describe('a lista de um cliente', () => {
  it('sem nenhuma escolha, toda máquina ativa aparece como "não definido" e o resumo conta', async () => {
    await maquinaComInventario(a, 'PC-1');
    await maquinaComInventario(a, 'PC-2');
    const l = await lista(a);
    expect(l.padrao).toBeNull();
    expect(l.maquinas.map((m) => m.estado)).toEqual(['nao_definido', 'nao_definido']);
    expect(l.resumo).toMatchObject({ nao_definido: 2, em_dia: 0 });
  });

  it('a escolha do cliente vale para todas; a da máquina vale mais; tirar a da máquina volta à do cliente', async () => {
    const m1 = await maquinaComInventario(
      a,
      'PC-1',
      [{ nome: 'Veeam Agent for Microsoft Windows' }],
      [{ nome: 'VeeamEndpointBackupSvc', estado: 'rodando' }],
    );
    await maquinaComInventario(a, 'PC-2', [{ nome: 'Google Chrome' }], []);
    expect((await doCliente(a, { programa: 'veeam', diasMaximos: 5 })).statusCode).toBe(204);
    let l = await lista(a);
    expect(l.padrao).toEqual({ programa: 'veeam', diasMaximos: 5 });
    expect(estadoDe(l, 'PC-1')).toMatchObject({
      estado: 'em_dia',
      esperado: { origem: 'cliente' },
    });
    expect(estadoDe(l, 'PC-2')).toMatchObject({ estado: 'nao_encontrado' });

    expect((await daMaquina(m1.id, { programa: 'nenhum' })).statusCode).toBe(204);
    l = await lista(a);
    expect(estadoDe(l, 'PC-1')).toMatchObject({
      estado: 'sem_backup',
      esperado: { programa: 'nenhum', origem: 'maquina' },
      proprio: { programa: 'nenhum' },
    });
    expect((await daMaquina(m1.id, { programa: null })).statusCode).toBe(204);
    l = await lista(a);
    expect(estadoDe(l, 'PC-1')).toMatchObject({ estado: 'em_dia', proprio: null });
    expect(l.resumo).toMatchObject({ em_dia: 1, nao_encontrado: 1 });
  });

  it('serviço parado do programa esperado é "parado"', async () => {
    await maquinaComInventario(
      a,
      'PC-1',
      [{ nome: 'Acronis Cyber Protect' }],
      [{ nome: 'AcronisAgent', estado: 'parado' }],
    );
    await doCliente(a, { programa: 'acronis' });
    expect(estadoDe(await lista(a), 'PC-1').estado).toBe('parado');
  });

  it('máquina sem inventário: "sem informação"; máquina desativada ou pendente de aprovação não entra', async () => {
    await criarMaquina(a, { nome: 'SEM-AGENTE' });
    await criarMaquina(a, { nome: 'DESATIVADA', ativo: false });
    await criarMaquina(a, { nome: 'PENDENTE', pendenteAprovacao: true });
    await doCliente(a, { programa: 'veeam' });
    const l = await lista(a);
    expect(l.maquinas.map((m) => m.nome)).toEqual(['SEM-AGENTE']);
    expect(l.maquinas[0]!.estado).toBe('sem_informacao');
  });

  it('inventário velho (mais de 3 dias) nunca é "em dia"', async () => {
    await maquinaComInventario(
      a,
      'PC-1',
      [{ nome: 'Veeam Agent' }],
      [{ nome: 'VeeamEndpointBackupSvc', estado: 'rodando' }],
    );
    await owner.pool.query(
      `update inventario_snapshot set coletado_em = now() - interval '5 days'`,
    );
    await doCliente(a, { programa: 'veeam' });
    expect(estadoDe(await lista(a), 'PC-1').estado).toBe('sem_informacao');
  });

  it('a lista não traz programas nem serviços da máquina: só o que a tela precisa', async () => {
    await maquinaComInventario(
      a,
      'PC-1',
      [{ nome: 'Veeam Agent' }, { nome: 'Programa Secreto' }],
      [],
    );
    await doCliente(a, { programa: 'veeam' });
    const corpo = (await ler(a, gestor)).body;
    expect(corpo).not.toMatch(/Programa Secreto/);
  });
});

describe('o backup do Windows lido pelo agente 0.22.0', () => {
  const ha = (dias: number) => new Date(Date.now() - dias * 86_400_000).toISOString();
  const comBackup = (backup: Record<string, unknown>) => ({ backup });

  it('em dia dentro do prazo, atrasado depois dele, atrasado se o último falhou e "não encontrado" se nunca houve', async () => {
    await maquinaComInventario(
      a,
      'EM-DIA',
      [],
      [],
      comBackup({ ultimoSucessoEm: ha(1), ultimoFalhou: false }),
    );
    await maquinaComInventario(
      a,
      'VELHO',
      [],
      [],
      comBackup({ ultimoSucessoEm: ha(6), ultimoFalhou: false }),
    );
    await maquinaComInventario(
      a,
      'FALHOU',
      [],
      [],
      comBackup({ ultimoSucessoEm: ha(1), ultimoFalhou: true }),
    );
    await maquinaComInventario(
      a,
      'NUNCA',
      [],
      [],
      comBackup({ ultimoSucessoEm: null, ultimoFalhou: null }),
    );
    await maquinaComInventario(a, 'AGENTE-ANTIGO', [], []);
    await doCliente(a, { programa: 'windows', diasMaximos: 3 });
    const l = await lista(a);
    expect(estadoDe(l, 'EM-DIA')).toMatchObject({
      estado: 'em_dia',
      programa: 'Backup do Windows',
    });
    expect(estadoDe(l, 'VELHO').estado).toBe('atrasado');
    expect(estadoDe(l, 'FALHOU').estado).toBe('atrasado');
    expect(estadoDe(l, 'NUNCA').estado).toBe('nao_encontrado');
    expect(estadoDe(l, 'AGENTE-ANTIGO').estado).toBe('sem_informacao');
    expect(estadoDe(l, 'EM-DIA').ultimoBackupEm).toBeTruthy();
    expect(estadoDe(l, 'AGENTE-ANTIGO').ultimoBackupEm).toBeNull();
  });

  it('o prazo escolhido vale: 10 dias aceita um backup de 6 dias', async () => {
    await maquinaComInventario(
      a,
      'VELHO',
      [],
      [],
      comBackup({ ultimoSucessoEm: ha(6), ultimoFalhou: false }),
    );
    await doCliente(a, { programa: 'windows', diasMaximos: 10 });
    expect(estadoDe(await lista(a), 'VELHO').estado).toBe('em_dia');
  });
});

describe('quem pode escolher e quem enxerga', () => {
  it('prazo e programa são validados', async () => {
    expect((await doCliente(a, { programa: 'outro' })).statusCode).toBe(400);
    expect((await doCliente(a, { programa: 'veeam', diasMaximos: 40 })).statusCode).toBe(400);
    expect((await doCliente(a, { programa: 'veeam', x: 1 })).statusCode).toBe(400);
  });

  it('o técnico da carteira escolhe; quem não edita máquinas não; o portal e o técnico de outro cliente ficam de fora', async () => {
    const m = await criarMaquina(a, { nome: 'PC-1' });
    expect((await doCliente(a, { programa: 'windows' }, tecnicoA)).statusCode).toBe(204);
    expect((await daMaquina(m.id, { programa: 'veeam' }, tecnicoA)).statusCode).toBe(204);
    expect((await doCliente(a, { programa: 'windows' }, semPermissao)).statusCode).toBe(403);
    expect((await daMaquina(m.id, { programa: 'veeam' }, semPermissao)).statusCode).toBe(403);
    // a customer user gets the 404 of a route that does not exist for them
    expect((await doCliente(a, { programa: 'windows' }, portal)).statusCode).toBe(404);
    expect((await ler(a, portal)).statusCode).toBe(404);
    expect((await doCliente(a, { programa: 'windows' }, tecnicoB)).statusCode).toBe(404);
    expect((await daMaquina(m.id, { programa: 'veeam' }, tecnicoB)).statusCode).toBe(404);
    expect((await ler(a, tecnicoB)).statusCode).toBe(404);
    expect((await get(t.app, `/api/clientes/${a.id}/backup`)).statusCode).toBe(401);
  });

  it('a escolha do cliente A nunca aparece no cliente B', async () => {
    await maquinaComInventario(b, 'PC-B', [], []);
    await doCliente(a, { programa: 'veeam' });
    const l = await lista(b);
    expect(l.padrao).toBeNull();
    expect(l.maquinas.map((m) => m.estado)).toEqual(['nao_definido']);
  });
});
