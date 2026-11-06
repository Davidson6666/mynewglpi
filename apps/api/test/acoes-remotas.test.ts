// Stage 5, step 8 (docs/etapa-5.md "Passo 8"): remote actions. The team asks for one action of a fixed catalog on an online machine;
// the agent waits for work over its own connection, receives at most one action once, and reports how it ended.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditoria, eventosMaquina } from '../src/db/schema.js';
import { AgenteFalso, gerarCodigo } from './helpers/agente-falso.js';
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

let cliente: Awaited<ReturnType<typeof criarCliente>>;
let maquina: Awaited<ReturnType<typeof criarMaquina>>;
let gestor: Cookies;
let tecnico: Cookies;
let semPermissao: Cookies;
let agente: AgenteFalso;

beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  maquina = await criarMaquina(cliente, { nome: 'PC-A' });
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  tecnico = (
    await usuarioLogado(t.app, {
      perfis: ['tecnico'],
      carteira: [cliente.id],
      individuais: [{ permissao: 'executar_acoes_remotas', concedida: true }],
    })
  ).cookies;
  semPermissao = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [cliente.id] }))
    .cookies;
  agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, gestor, maquina.id));
  expect((await agente.batimento()).statusCode).toBe(200);
});

const enviar = (cookies: Cookies, method: 'POST' | 'PUT', url: string, payload: object = {}) =>
  t.app.inject({ method, url, payload, cookies, headers: { origin: ORIGEM } });
const ligar = (ativas = true) =>
  enviar(gestor, 'PUT', `/api/clientes/${cliente.id}/acoes-remotas`, { ativas });
const pedir = (cookies: Cookies, acao: string, extra: object = {}) =>
  enviar(cookies, 'POST', `/api/maquinas/${maquina.id}/acoes`, { acao, ...extra });
const historico = async (cookies: Cookies = gestor) =>
  (await get(t.app, `/api/maquinas/${maquina.id}/acoes`, cookies)).json<
    {
      id: string;
      acao: string;
      estado: string;
      numeros: Record<string, number> | null;
      pedidaPor: string;
    }[]
  >();
const eventos = async (tipo: string) =>
  (await owner.db.select().from(eventosMaquina)).filter((e) => e.tipo === tipo);
const auditorias = async (acao: string) =>
  (await owner.db.select().from(auditoria)).filter((a) => a.acao === acao);

describe('o recurso nasce desligado em cada cliente', () => {
  it('sem ligar, o pedido é recusado com uma frase clara e o agente recebe "desligado"', async () => {
    const r = await pedir(gestor, 'rede_limpar_dns');
    expect(r.statusCode).toBe(409);
    expect(r.json().mensagem).toMatch(/desligadas para este cliente/);
    expect((await agente.acoes()).json()).toEqual({ ativas: false, acoes: [] });
  });

  it('quem gerencia clientes liga e desliga, e fica na auditoria; técnico sem essa permissão não liga', async () => {
    expect(
      (await enviar(tecnico, 'PUT', `/api/clientes/${cliente.id}/acoes-remotas`, { ativas: true }))
        .statusCode,
    ).toBe(403);
    expect((await ligar()).json()).toEqual({ ativas: true, alterado: true });
    expect((await ligar()).json()).toEqual({ ativas: true, alterado: false });
    expect(await auditorias('acoes_remotas_ligadas')).toHaveLength(1);
    expect((await ligar(false)).statusCode).toBe(200);
    expect(await auditorias('acoes_remotas_desligadas')).toHaveLength(1);
  });

  it('desligar invalida na hora o que ainda não foi entregue ao agente', async () => {
    await ligar();
    expect((await pedir(gestor, 'rede_limpar_dns')).statusCode).toBe(201);
    await ligar(false);
    await ligar();
    expect((await agente.acoes()).json()).toEqual({ ativas: true, acoes: [] });
    expect((await historico())[0]?.estado).toBe('expirada');
  });
});

describe('pedir uma ação', () => {
  beforeEach(async () => {
    await ligar();
  });

  it('só quem tem a permissão nova (técnico com a permissão, gestor e admin); técnico comum recebe 403', async () => {
    expect((await pedir(semPermissao, 'rede_limpar_dns')).statusCode).toBe(403);
    expect((await pedir(tecnico, 'rede_limpar_dns')).statusCode).toBe(201);
  });

  it('só o catálogo: qualquer outro texto é recusado antes de chegar ao banco, e nada é gravado', async () => {
    for (const acao of [
      'cmd /c dir',
      'powershell',
      'REINICIAR',
      '',
      'reiniciar; del',
      'format c:',
    ]) {
      expect((await pedir(gestor, acao)).statusCode, acao).toBe(400);
    }
    expect(
      (
        await enviar(gestor, 'POST', `/api/maquinas/${maquina.id}/acoes`, {
          acao: 'reiniciar',
          comando: 'x',
        })
      ).statusCode,
    ).toBe(400);
    expect((await owner.pool.query('select 1 from acoes_remotas')).rowCount).toBe(0);
  });

  it('reiniciar tem prazo padrão de 5 minutos, aceita de 1 a 30 e recusa o resto; as outras ações não levam prazo', async () => {
    expect((await pedir(gestor, 'reiniciar', { prazoSegundos: 10 })).statusCode).toBe(400);
    expect((await pedir(gestor, 'reiniciar', { prazoSegundos: 4000 })).statusCode).toBe(400);
    const a = (await pedir(gestor, 'reiniciar')).json();
    expect(
      (await owner.pool.query('select prazo_segundos from acoes_remotas where id = $1', [a.id]))
        .rows[0].prazo_segundos,
    ).toBe(300);
    await owner.pool.query('delete from acoes_remotas');
    const b = (await pedir(gestor, 'rede_limpar_dns', { prazoSegundos: 600 })).json();
    expect(
      (await owner.pool.query('select prazo_segundos from acoes_remotas where id = $1', [b.id]))
        .rows[0].prazo_segundos,
    ).toBeNull();
  });

  it('reiniciar "agora, sem aviso" (prazo 0) é aceito, o agente recebe a marca "agora", e 59 s continua recusado', async () => {
    expect((await pedir(gestor, 'reiniciar', { prazoSegundos: 59 })).statusCode).toBe(400);
    expect((await pedir(gestor, 'reiniciar', { prazoSegundos: -1 })).statusCode).toBe(400);
    const a = (await pedir(gestor, 'reiniciar', { prazoSegundos: 0 })).json();
    expect(
      (await owner.pool.query('select prazo_segundos from acoes_remotas where id = $1', [a.id]))
        .rows[0].prazo_segundos,
    ).toBe(0);
    const recebida = (await agente.acoes()).json();
    expect(recebida.acoes).toEqual([
      { id: a.id, acao: 'reiniciar', prazoSegundos: 0, agora: true },
    ]);
    // A restart with a countdown never carries the flag.
    await owner.pool.query('delete from acoes_remotas');
    const b = (await pedir(gestor, 'reiniciar', { prazoSegundos: 60 })).json();
    expect((await agente.acoes()).json().acoes).toEqual([
      { id: b.id, acao: 'reiniciar', prazoSegundos: 60 },
    ]);
    // Another action never takes a time, not even zero.
    await owner.pool.query('delete from acoes_remotas');
    expect((await pedir(gestor, 'rede_limpar_dns', { prazoSegundos: 0 })).statusCode).toBe(201);
    const c = await owner.pool.query('select prazo_segundos from acoes_remotas');
    expect(c.rows[0].prazo_segundos).toBeNull();
  });

  it('máquina offline, desativada ou aguardando aprovação não recebe', async () => {
    await owner.pool.query(
      "update maquinas set ultimo_contato_em = now() - interval '20 minutes' where id = $1",
      [maquina.id],
    );
    const r = await pedir(gestor, 'rede_limpar_dns');
    expect(r.statusCode).toBe(409);
    expect(r.json().mensagem).toMatch(/offline/);
    await owner.pool.query(
      'update maquinas set ultimo_contato_em = now(), pendente_aprovacao = true where id = $1',
      [maquina.id],
    );
    expect((await pedir(gestor, 'rede_limpar_dns')).json().mensagem).toMatch(/aguarda aprovação/);
  });

  it('grava no histórico da máquina e na auditoria quem pediu e o quê (nunca um texto livre)', async () => {
    expect((await pedir(gestor, 'impressora_limpar_fila')).statusCode).toBe(201);
    const [e] = await eventos('acao_remota_pedida');
    expect(e?.dadosNovos).toMatchObject({ acao: 'impressora_limpar_fila' });
    expect(e?.autorId).not.toBeNull();
    expect(await auditorias('acao_remota_pedida')).toHaveLength(1);
  });

  it('uma ação por vez na máquina, até ela terminar ou ficar sem resposta; e no máximo 20 por hora', async () => {
    const a = (await pedir(gestor, 'rede_limpar_dns')).json();
    const segunda = await pedir(gestor, 'rede_renovar_ip');
    expect(segunda.statusCode).toBe(409);
    expect(segunda.json().mensagem).toMatch(/em andamento/);
    // Handed over and closed: the next one is allowed.
    await agente.acoes();
    expect(
      (await agente.resultadoDaAcao(a.id, { resultado: 'concluida', codigo: 'ok' })).statusCode,
    ).toBe(200);
    expect((await pedir(gestor, 'rede_renovar_ip')).statusCode).toBe(201);
    // The flood: twenty in the last hour.
    await owner.pool.query('delete from acoes_remotas');
    await owner.pool.query(
      `insert into acoes_remotas (cliente_id, maquina_id, acao, pedida_por_id, expira_em, concluida_em, resultado, codigo_resultado)
       select $1, $2, 'rede_limpar_dns', (select id from usuarios limit 1), now(), now(), 'concluida', 'ok' from generate_series(1, 20)`,
      [cliente.id, maquina.id],
    );
    expect((await pedir(gestor, 'rede_limpar_dns')).statusCode).toBe(429);
  });

  it('uma ação que o agente não pegou em 10 minutos vence e não fica guardada para depois', async () => {
    const a = (await pedir(gestor, 'rede_limpar_dns')).json();
    await owner.pool.query(
      "update acoes_remotas set expira_em = now() - interval '1 minute' where id = $1",
      [a.id],
    );
    expect((await agente.acoes()).json()).toEqual({ ativas: true, acoes: [] });
    expect((await historico())[0]?.estado).toBe('expirada');
    expect((await pedir(gestor, 'rede_renovar_ip')).statusCode).toBe(201);
  });
});

describe('o agente', () => {
  beforeEach(async () => {
    await ligar();
  });

  it('recebe a ação UMA vez só, com o código e o prazo, nunca um comando', async () => {
    const a = (await pedir(gestor, 'reiniciar', { prazoSegundos: 120 })).json();
    const r = (await agente.acoes()).json();
    expect(r).toEqual({
      ativas: true,
      acoes: [{ id: a.id, acao: 'reiniciar', prazoSegundos: 120 }],
    });
    expect((await agente.acoes()).json()).toEqual({ ativas: true, acoes: [] });
    expect((await historico())[0]?.estado).toBe('em_execucao');
  });

  it('a espera longa devolve a ação assim que ela é pedida (sem esperar o fim do prazo)', async () => {
    const inicio = Date.now();
    const espera = agente.acoes(8);
    await new Promise((r) => setTimeout(r, 1500));
    await pedir(gestor, 'impressora_reiniciar');
    const r = (await espera).json();
    expect(r.acoes).toHaveLength(1);
    expect(Date.now() - inicio).toBeLessThan(6000);
  });

  it('sem trabalho, a espera termina vazia no tempo pedido', async () => {
    const inicio = Date.now();
    expect((await agente.acoes(2)).json()).toEqual({ ativas: true, acoes: [] });
    expect(Date.now() - inicio).toBeGreaterThanOrEqual(1500);
  });

  it('o resultado fecha a ação, vai para o histórico da máquina e para a tela com os números', async () => {
    const a = (await pedir(gestor, 'limpar_temporarios')).json();
    await agente.acoes();
    expect(
      (
        await agente.resultadoDaAcao(a.id, {
          resultado: 'concluida',
          codigo: 'ok',
          numeros: { arquivos: 120, bytes: 52_428_800 },
        })
      ).statusCode,
    ).toBe(200);
    const [h] = await historico();
    expect(h).toMatchObject({
      acao: 'limpar_temporarios',
      estado: 'concluida',
      numeros: { arquivos: 120, bytes: 52_428_800 },
    });
    const [e] = await eventos('acao_remota_concluida');
    expect(e?.dadosNovos).toMatchObject({ resultado: 'concluida', codigo: 'ok' });
    // Reporting twice changes nothing.
    expect(
      (await agente.resultadoDaAcao(a.id, { resultado: 'falhou', codigo: 'x' })).statusCode,
    ).toBe(200);
    expect((await historico())[0]?.estado).toBe('concluida');
    expect(await eventos('acao_remota_concluida')).toHaveLength(1);
  });

  it('falha e recusa do agente ficam registradas com o código, sem texto livre', async () => {
    const a = (await pedir(gestor, 'impressora_reiniciar')).json();
    await agente.acoes();
    const ruim = [
      { resultado: 'falhou', codigo: 'C:\\Windows\\x' },
      { resultado: 'ok', codigo: 'ok' },
      { resultado: 'falhou', codigo: 'spooler', extra: 1 },
      { resultado: 'falhou', codigo: 'spooler', numeros: { 'a b': 1 } },
    ];
    for (const corpo of ruim)
      expect((await agente.resultadoDaAcao(a.id, corpo)).statusCode).toBe(400);
    expect(
      (await agente.resultadoDaAcao(a.id, { resultado: 'falhou', codigo: 'spooler' })).statusCode,
    ).toBe(200);
    expect((await historico())[0]?.estado).toBe('falhou');
  });

  it('um resultado de ação que nunca foi entregue, ou que não existe, dá 404 e não muda nada', async () => {
    const a = (await pedir(gestor, 'rede_limpar_dns')).json();
    expect(
      (await agente.resultadoDaAcao(a.id, { resultado: 'concluida', codigo: 'ok' })).statusCode,
    ).toBe(404);
    expect(
      (
        await agente.resultadoDaAcao('11111111-1111-4111-8111-111111111111', {
          resultado: 'concluida',
          codigo: 'ok',
        })
      ).statusCode,
    ).toBe(404);
    expect((await historico())[0]?.estado).toBe('aguardando');
  });

  it('sem credencial, com token falso ou com a impressão de outra máquina: 401 (e a cópia de disco é revogada)', async () => {
    expect(
      (await t.app.inject({ method: 'GET', url: '/api/agente/acoes?espera=0' })).statusCode,
    ).toBe(401);
    const falso = new AgenteFalso(t.app);
    falso.token = 'cba_' + 'A'.repeat(43);
    expect((await falso.acoes()).statusCode).toBe(401);
    const copia = agente.comoOutraMaquina('c'.repeat(64));
    expect((await copia.acoes()).statusCode).toBe(401);
    expect((await agente.acoes()).statusCode).toBe(401);
  });
});

describe('quem sou eu (o atalho do desktop)', () => {
  it('o agente recebe o código da PRÓPRIA máquina e mais nada', async () => {
    const r = await agente.eu();
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ maquinaId: maquina.id });
  });

  it('sem credencial, token falso ou cópia de disco: 401, e a cópia é revogada', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/agente/eu' })).statusCode).toBe(401);
    const falso = new AgenteFalso(t.app);
    falso.token = 'cba_' + 'A'.repeat(43);
    expect((await falso.eu()).statusCode).toBe(401);
    expect((await agente.comoOutraMaquina('c'.repeat(64)).eu()).statusCode).toBe(401);
    expect((await agente.eu()).statusCode).toBe(401);
  });
});
