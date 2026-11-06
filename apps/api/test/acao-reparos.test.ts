// Repairs, service control and uninstall (2026-11-05, migration 0049): the team asks for a repair, or for a service or a program of the
// machine's LAST INVENTORY; the target is checked by the schema, by the database function and by a table constraint; the agent
// receives the code and the target and nothing else; a deep repair has its own wait; the batch carries only what is safe.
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
import {
  criarCliente,
  criarMaquina,
  encerrarConexoes,
  erroDoBanco,
  limparBanco,
  owner,
} from './helpers/db.js';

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
let cliente: Cliente;
let maquina: Awaited<ReturnType<typeof criarMaquina>>;
let gestor: Cookies;
let tecnico: Cookies;
let agente: AgenteFalso;

const enviar = (cookies: Cookies, method: 'POST' | 'PUT', url: string, payload: object = {}) =>
  t.app.inject({ method, url, payload, cookies, headers: { origin: ORIGEM } });

beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  maquina = await criarMaquina(cliente, { nome: 'VENDAS' });
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [cliente.id] })).cookies;
  agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, gestor, maquina.id));
  expect((await agente.batimento()).statusCode).toBe(200);
  const inv = inventarioExemplo();
  inv.software.push(
    { nome: 'Adobe Reader', versao: '24.1', editor: 'Adobe' },
    { nome: 'Avast Free Antivirus', versao: '24.9', editor: 'Gen Digital' },
    { nome: 'Microsoft Defender Antivirus', versao: '4.18', editor: 'Microsoft' },
  );
  inv.servicos.push({ nome: 'RpcSs', estado: 'rodando' }, { nome: 'AnyDesk', estado: 'rodando' });
  expect((await agente.inventario(inv)).statusCode).toBe(200);
  await enviar(gestor, 'PUT', `/api/clientes/${cliente.id}/acoes-remotas`, { ativas: true });
});

const pedir = (corpo: object, cookies = gestor, id = maquina.id) =>
  enviar(cookies, 'POST', `/api/maquinas/${id}/acoes`, corpo);
const linhas = async () => (await owner.pool.query('select * from acoes_remotas')).rows;

describe('os reparos sem alvo', () => {
  it.each([
    'correcao_rapida',
    'correcao_profunda',
    'rede_redefinir',
    'windows_update_buscar',
    'medir_temperatura',
  ])('%s é aceito, não leva alvo nem prazo, e o agente recebe só o código', async (acao) => {
    const r = await pedir({ acao });
    expect(r.statusCode, r.body).toBe(201);
    const [linha] = await linhas();
    expect(linha).toMatchObject({ acao, alvo: null, prazo_segundos: null });
    const entregue = (await agente.acoes()).json<{ acoes: Array<Record<string, unknown>> }>()
      .acoes[0]!;
    expect(entregue.acao).toBe(acao);
    expect(entregue.alvo).toBeUndefined();
  });

  it('o técnico só pede com a permissão dada pelo admin; sem ela, ou de outro cliente, não', async () => {
    // By default a technician has no permission to run remote actions (it is given one by one).
    expect((await pedir({ acao: 'correcao_rapida' }, tecnico)).statusCode).toBe(403);
    const { cookies: comPermissao } = await usuarioLogado(t.app, {
      perfis: ['tecnico'],
      carteira: [cliente.id],
      individuais: [{ permissao: 'executar_acoes_remotas', concedida: true }],
    });
    expect((await pedir({ acao: 'correcao_rapida' }, comPermissao)).statusCode).toBe(201);
    const { cookies: foraDaCarteira } = await usuarioLogado(t.app, {
      perfis: ['tecnico'],
      individuais: [{ permissao: 'executar_acoes_remotas', concedida: true }],
    });
    expect((await pedir({ acao: 'correcao_rapida' }, foraDaCarteira)).statusCode).toBe(404);
    const { cookies: cliente1 } = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      tipo: 'cliente',
      clientes: [cliente.id],
    });
    expect([403, 404]).toContain((await pedir({ acao: 'correcao_rapida' }, cliente1)).statusCode);
  });
});

describe('o alvo de um serviço', () => {
  it('um serviço da lista do último inventário é aceito e o agente recebe o nome', async () => {
    for (const acao of ['servico_parar', 'servico_iniciar', 'servico_reiniciar']) {
      await owner.pool.query('delete from acoes_remotas');
      const r = await pedir({ acao, alvo: 'Spooler' });
      expect(r.statusCode, `${acao} ${r.body}`).toBe(201);
      expect((await linhas())[0]).toMatchObject({ acao, alvo: 'Spooler' });
      const entregue = (await agente.acoes()).json<{
        acoes: Array<{ acao: string; alvo?: string }>;
      }>().acoes[0]!;
      expect(entregue).toMatchObject({ acao, alvo: 'Spooler' });
    }
  });

  it('um serviço que NÃO está no último inventário é recusado (e nada é gravado)', async () => {
    const r = await pedir({ acao: 'servico_parar', alvo: 'ServicoQueNaoExiste' });
    expect(r.statusCode).toBe(400);
    expect(r.json<{ mensagem: string }>().mensagem).toMatch(/lista|inventário/i);
    expect(await linhas()).toHaveLength(0);
  });

  it('os serviços protegidos são recusados mesmo estando na lista da máquina', async () => {
    for (const alvo of ['RpcSs', 'AnyDesk']) {
      const r = await pedir({ acao: 'servico_parar', alvo });
      expect(r.statusCode, alvo).toBe(400);
    }
    // wuauserv: restart yes, stop no.
    expect((await pedir({ acao: 'servico_parar', alvo: 'wuauserv' })).statusCode).toBe(400);
    expect((await pedir({ acao: 'servico_reiniciar', alvo: 'wuauserv' })).statusCode).toBe(201);
    expect(await linhas()).toHaveLength(1);
  });

  it('um nome com símbolos nunca chega ao banco, e sem alvo não há pedido', async () => {
    for (const alvo of ['x;calc', 'a b', '$(id)', '../x', '']) {
      expect((await pedir({ acao: 'servico_parar', alvo })).statusCode, alvo).toBe(400);
    }
    expect((await pedir({ acao: 'servico_parar' })).statusCode).toBe(400);
    expect(await linhas()).toHaveLength(0);
  });

  it('só as ações de serviço e de desinstalação levam alvo', async () => {
    expect((await pedir({ acao: 'correcao_rapida', alvo: 'Spooler' })).statusCode).toBe(400);
    expect((await pedir({ acao: 'reiniciar', alvo: 'Spooler' })).statusCode).toBe(400);
  });
});

describe('a desinstalação', () => {
  it('um programa da lista do último inventário é aceito, com o nome exato', async () => {
    const r = await pedir({ acao: 'programa_desinstalar', alvo: 'Adobe Reader' });
    expect(r.statusCode, r.body).toBe(201);
    expect((await linhas())[0]).toMatchObject({
      acao: 'programa_desinstalar',
      alvo: 'Adobe Reader',
    });
    const entregue = (await agente.acoes()).json<{ acoes: Array<{ alvo?: string }> }>().acoes[0]!;
    expect(entregue.alvo).toBe('Adobe Reader');
  });

  it('um programa fora da lista é recusado', async () => {
    const r = await pedir({ acao: 'programa_desinstalar', alvo: 'Programa Fantasma' });
    expect(r.statusCode).toBe(400);
    expect(await linhas()).toHaveLength(0);
  });

  it('o AnyDesk e a proteção do próprio Windows (que estão na lista) nunca são desinstalados', async () => {
    for (const alvo of ['AnyDesk', 'Microsoft Defender Antivirus']) {
      expect((await pedir({ acao: 'programa_desinstalar', alvo })).statusCode, alvo).toBe(400);
    }
    expect(await linhas()).toHaveLength(0);
  });

  it('um antivírus de terceiros (Avast) PODE ser desinstalado (David, 2026-11-06)', async () => {
    const r = await pedir({ acao: 'programa_desinstalar', alvo: 'Avast Free Antivirus' });
    expect(r.statusCode, r.body).toBe(201);
    expect((await linhas())[0]).toMatchObject({
      acao: 'programa_desinstalar',
      alvo: 'Avast Free Antivirus',
    });
  });

  it('o histórico da máquina mostra o programa, e o evento da máquina também', async () => {
    await pedir({ acao: 'programa_desinstalar', alvo: 'Adobe Reader' });
    const h = await get(t.app, `/api/maquinas/${maquina.id}/acoes`, gestor);
    expect(h.json<Array<{ alvo?: string }>>()[0]?.alvo).toBe('Adobe Reader');
    const ev = await owner.pool.query(
      "select dados_novos from eventos_maquina where tipo = 'acao_remota_pedida'",
    );
    expect(ev.rows[0].dados_novos).toMatchObject({
      acao: 'programa_desinstalar',
      alvo: 'Adobe Reader',
    });
  });
});

describe('o banco também guarda as regras (mesmo sem a API)', () => {
  it('recusa um alvo em uma ação que não leva, e uma ação de alvo sem ele', async () => {
    const base = `insert into acoes_remotas (cliente_id, maquina_id, acao, alvo, pedida_por_id, expira_em)
      select $1, $2, $3, $4, (select id from usuarios limit 1), now() + interval '10 minutes'`;
    const falha = (acao: string, alvo: string | null) =>
      erroDoBanco(owner.pool.query(base, [cliente.id, maquina.id, acao, alvo]));
    expect(await falha('correcao_rapida', 'x')).toMatch(/acoes_remotas_(parametros|alvo)/);
    expect(await falha('servico_parar', null)).toMatch(/acoes_remotas_parametros/);
    expect(await falha('servico_parar', 'x;calc')).toMatch(/acoes_remotas_alvo/);
    expect(await falha('programa_desinstalar', 'a\nb')).toMatch(/acoes_remotas_alvo/);
    expect(await falha('programa_desinstalar', 'x'.repeat(201))).toMatch(/acoes_remotas_alvo/);
    expect(await falha('formatar_disco', null)).toMatch(/acoes_remotas_acao_valida/);
  });
});

describe('a correção profunda leva até uma hora', () => {
  it('enquanto ela roda (mais de 15 minutos), outra ação na máquina é recusada; passada 1h15, libera', async () => {
    expect((await pedir({ acao: 'correcao_profunda' })).statusCode).toBe(201);
    await agente.acoes();
    await owner.pool.query("update acoes_remotas set pedida_em = now() - interval '40 minutes'");
    const r = await pedir({ acao: 'correcao_rapida' });
    expect(r.statusCode).toBe(409);
    expect(r.json<{ mensagem: string }>().mensagem).toMatch(/andamento/);
    await owner.pool.query("update acoes_remotas set pedida_em = now() - interval '80 minutes'");
    expect((await pedir({ acao: 'correcao_rapida' })).statusCode).toBe(201);
  });

  it('uma ação comum continua sendo dada por perdida depois de 15 minutos', async () => {
    expect((await pedir({ acao: 'correcao_rapida' })).statusCode).toBe(201);
    await agente.acoes();
    await owner.pool.query("update acoes_remotas set pedida_em = now() - interval '20 minutes'");
    expect((await pedir({ acao: 'correcao_rapida' })).statusCode).toBe(201);
  });

  it('o histórico não chama a correção profunda de "sem resposta" aos 40 minutos', async () => {
    await pedir({ acao: 'correcao_profunda' });
    await agente.acoes();
    await owner.pool.query("update acoes_remotas set pedida_em = now() - interval '40 minutes'");
    const h = await get(t.app, `/api/maquinas/${maquina.id}/acoes`, gestor);
    expect(h.json<Array<{ estado: string }>>()[0]?.estado).toBe('em_execucao');
  });
});

describe('o lote', () => {
  it('aceita correção rápida, profunda, busca de atualizações e temperatura', async () => {
    for (const acao of ['correcao_rapida', 'windows_update_buscar', 'medir_temperatura']) {
      await owner.pool.query('delete from acoes_remotas');
      const r = await enviar(gestor, 'POST', '/api/acoes-remotas/lote', {
        acao,
        maquinaIds: [maquina.id],
      });
      expect(r.statusCode, `${acao} ${r.body}`).toBe(200);
      expect(r.json<{ itens: Array<{ ok: boolean }> }>().itens[0]?.ok, acao).toBe(true);
    }
  });

  it('nunca leva reinício, rede, serviço nem desinstalação', async () => {
    for (const acao of ['reiniciar', 'rede_redefinir', 'servico_parar', 'programa_desinstalar']) {
      const r = await enviar(gestor, 'POST', '/api/acoes-remotas/lote', {
        acao,
        maquinaIds: [maquina.id],
      });
      expect(r.statusCode, acao).toBe(400);
    }
    expect(await linhas()).toHaveLength(0);
  });
});

describe('o resultado dos reparos', () => {
  it('o agente reporta código e números, e a ação fica concluída', async () => {
    await pedir({ acao: 'correcao_rapida' });
    const a = (await agente.acoes()).json<{ acoes: Array<{ id: string }> }>().acoes[0]!;
    const r = await agente.resultadoDaAcao(a.id, {
      resultado: 'concluida',
      codigo: 'ok',
      numeros: { arquivos: 120, bytes: 5_000_000 },
    });
    expect(r.statusCode).toBe(200);
    const h = await get(t.app, `/api/maquinas/${maquina.id}/acoes`, gestor);
    expect(h.json<Array<{ estado: string; numeros: Record<string, number> }>>()[0]).toMatchObject({
      estado: 'concluida',
      numeros: { arquivos: 120, bytes: 5_000_000 },
    });
  });
});
