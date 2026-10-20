// MANDATORY isolation tests for the collection agent (stage 5, step 1). A token reaches only its own
// machine; a customer never sees the agent, the code or the inventory; the team sees only its
// portfolio; the application role cannot write the agent tables nor read the hashes; and the
// agent's routes accept nothing but a machine token.
import { sql } from 'drizzle-orm';
import { hashToken } from '../src/seguranca/tokens.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  criarAppTeste,
  get,
  post,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import {
  AgenteFalso,
  IMPRESSAO_B,
  gerarCodigo,
  inventarioExemplo,
} from './helpers/agente-falso.js';
import {
  comoApp,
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
let a: Cliente;
let b: Cliente;
let maquinaA: { id: string };
let maquinaB: { id: string };
let tecnicoA: Cookies;
let tecnicoB: Cookies;
let gestor: Cookies;
let clienteA: { usuario: { id: string }; cookies: Cookies };
let agenteA: AgenteFalso;
let agenteB: AgenteFalso;

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  maquinaA = await criarMaquina(a, { nome: 'PC-A', serial: 'SN-DE-A' });
  maquinaB = await criarMaquina(b, { nome: 'PC-B', serial: 'SN-DE-B' });
  tecnicoA = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
  tecnicoB = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [b.id] })).cookies;
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  clienteA = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
  });
  agenteA = new AgenteFalso(t.app);
  await agenteA.registrarOuFalhar(await gerarCodigo(t.app, tecnicoA, maquinaA.id));
  agenteB = new AgenteFalso(t.app, IMPRESSAO_B);
  await agenteB.registrarOuFalhar(await gerarCodigo(t.app, tecnicoB, maquinaB.id));
});

const maquina = async (id: string) =>
  (await owner.pool.query('select * from maquinas where id = $1', [id])).rows[0];
const contar = async (tabela: string, maquinaId: string) =>
  Number(
    (await owner.pool.query(`select count(*) from ${tabela} where maquina_id = $1`, [maquinaId]))
      .rows[0].count,
  );

describe('a token reaches only its own machine', () => {
  it('the inventory of agent A changes machine A and nothing about machine B', async () => {
    const antesB = await maquina(maquinaB.id);
    const eventosB = await contar('eventos_maquina', maquinaB.id);
    expect((await agenteA.inventario()).statusCode).toBe(200);
    expect(await maquina(maquinaB.id)).toEqual(antesB);
    expect(await contar('eventos_maquina', maquinaB.id)).toBe(eventosB);
    expect(await contar('inventario_snapshot', maquinaB.id)).toBe(0);
    expect(await contar('inventario_snapshot', maquinaA.id)).toBe(1);
  });

  it('the agent cannot name a machine, a customer or an agent: the keys are refused', async () => {
    for (const extra of [{ maquinaId: maquinaB.id }, { clienteId: b.id }, { agenteId: 'x' }]) {
      const r = await t.app.inject({
        method: 'POST',
        url: '/api/agente/inventario',
        payload: {
          chaveEnvio: '22222222-2222-4222-8222-222222222222',
          coletadoEm: new Date().toISOString(),
          dados: inventarioExemplo(),
          ...extra,
        },
        headers: {
          authorization: `Bearer ${agenteA.token}`,
          'x-agente-impressao': agenteA.impressao,
        },
      });
      expect(r.statusCode).toBe(400);
    }
    // Neither does a header, a query string or a path: the answer is the same, and B is untouched.
    const r = await t.app.inject({
      method: 'POST',
      url: `/api/agente/inventario?maquinaId=${maquinaB.id}`,
      payload: {
        chaveEnvio: '33333333-3333-4333-8333-333333333333',
        coletadoEm: new Date().toISOString(),
        dados: inventarioExemplo(),
      },
      headers: {
        authorization: `Bearer ${agenteA.token}`,
        'x-agente-impressao': agenteA.impressao,
        'x-maquina-id': maquinaB.id,
      },
    });
    expect(r.statusCode).toBe(200);
    expect(await contar('inventario_snapshot', maquinaB.id)).toBe(0);
    expect(await contar('inventario_snapshot', maquinaA.id)).toBe(1);
  });

  it('the same serial number in two customers is allowed and never crosses over', async () => {
    await owner.pool.query(`update maquinas set serial = null where id = $1`, [maquinaA.id]);
    const r = await agenteA.inventario(
      inventarioExemplo({
        maquina: { nome: 'x', fabricante: null, modelo: null, numeroSerie: 'SN-DE-B' },
      }),
    );
    expect(r.statusCode).toBe(200);
    expect((await maquina(maquinaA.id)).serial).toBe('SN-DE-B');
    expect((await maquina(maquinaB.id)).serial).toBe('SN-DE-B');
    expect((await maquina(maquinaB.id)).campos_coletados).toEqual([]);
  });

  it("revoking machine A's agent leaves agent B working", async () => {
    await post(t.app, `/api/maquinas/${maquinaA.id}/agente/revogar`, {}, tecnicoA);
    expect((await agenteA.batimento()).statusCode).toBe(401);
    expect((await agenteB.batimento()).statusCode).toBe(200);
  });

  it('a code of machine A enrolls machine A, never B (the code decides the machine, not the agent)', async () => {
    const codigo = await gerarCodigo(t.app, tecnicoA, maquinaA.id);
    const novo = new AgenteFalso(t.app, 'c'.repeat(64));
    await novo.registrarOuFalhar(codigo);
    expect((await novo.inventario()).statusCode).toBe(200);
    expect(await contar('inventario_snapshot', maquinaA.id)).toBe(1);
    expect(await contar('inventario_snapshot', maquinaB.id)).toBe(0);
    expect((await agenteB.batimento()).statusCode).toBe(200);
  });
});

describe('the agent routes accept only a machine token', () => {
  it('a team or customer session, without the token, is 401 on every agent route', async () => {
    const chamadas = [
      ['/api/agente/batimento', { versao: '0.1.0' }],
      [
        '/api/agente/inventario',
        {
          chaveEnvio: '44444444-4444-4444-8444-444444444444',
          coletadoEm: new Date().toISOString(),
          dados: inventarioExemplo(),
        },
      ],
    ] as const;
    for (const cookies of [tecnicoA, gestor, clienteA.cookies]) {
      for (const [url, payload] of chamadas) {
        const r = await t.app.inject({
          method: 'POST',
          url,
          payload,
          cookies,
          headers: { 'x-agente-impressao': 'a'.repeat(64) },
        });
        expect(r.statusCode, url).toBe(401);
      }
    }
  });

  it("an agent's token opens no door of the team or of the portal", async () => {
    const cabecalhos = {
      authorization: `Bearer ${agenteA.token}`,
      'x-agente-impressao': agenteA.impressao,
    };
    for (const url of [
      '/api/maquinas',
      `/api/maquinas/${maquinaA.id}`,
      `/api/maquinas/${maquinaA.id}/agente`,
      `/api/maquinas/${maquinaA.id}/inventario`,
      '/api/chamados',
      '/api/portal/maquinas',
      '/api/auth/sessao',
    ]) {
      const r = await t.app.inject({ method: 'GET', url, headers: cabecalhos });
      expect(r.statusCode, url).toBe(401);
    }
  });

  it('per-address limit: a flood of requests from one address is answered 429', async () => {
    const pequeno = await criarAppTeste({ config: { LIMITE_AGENTE_POR_MIN: 5 } });
    try {
      const falso = new AgenteFalso(pequeno.app);
      falso.token = agenteA.token;
      const codigos: number[] = [];
      for (let i = 0; i < 8; i++) codigos.push((await falso.batimento()).statusCode);
      expect(codigos.slice(0, 5).every((c) => c === 200)).toBe(true);
      expect(codigos.slice(5).every((c) => c === 429)).toBe(true);
    } finally {
      await pequeno.app.close();
    }
  });

  it("the agent's allowance is not eaten by a person's browsing from the same address, nor the other way round", async () => {
    const pequeno = await criarAppTeste({ config: { LIMITE_AGENTE_POR_MIN: 3 } });
    try {
      const falso = new AgenteFalso(pequeno.app);
      falso.token = agenteA.token;
      // Plenty of ordinary requests from the same address (the technician's screens)...
      for (let i = 0; i < 20; i++) {
        const r = await get(pequeno.app, '/api/auth/sessao', tecnicoA);
        expect(r.statusCode).toBe(200);
      }
      // ...and the agent still has its own 3.
      const respostas: number[] = [];
      for (let i = 0; i < 4; i++) respostas.push((await falso.batimento()).statusCode);
      expect(respostas).toEqual([200, 200, 200, 429]);
      // The agent being limited does not limit the person.
      expect((await get(pequeno.app, '/api/auth/sessao', tecnicoA)).statusCode).toBe(200);
    } finally {
      await pequeno.app.close();
    }
  });
});

describe('the team sees only its portfolio', () => {
  const rotas = (id: string) =>
    [
      ['GET', `/api/maquinas/${id}/agente`],
      ['GET', `/api/maquinas/${id}/inventario`],
      ['POST', `/api/maquinas/${id}/agente/codigo`],
      ['DELETE', `/api/maquinas/${id}/agente/codigo`],
      ['POST', `/api/maquinas/${id}/agente/revogar`],
    ] as const;

  it('a technician of customer B gets 404 for every agent route of machine A, and nothing changes', async () => {
    await agenteA.inventario();
    const antes = JSON.stringify(
      (await owner.pool.query('select id, revogado_em from agentes order by id')).rows,
    );
    for (const [metodo, url] of rotas(maquinaA.id)) {
      const r = await t.app.inject({
        method: metodo,
        url,
        payload: metodo === 'POST' ? {} : undefined,
        cookies: tecnicoB,
        headers: { origin: 'http://localhost:5173' },
      });
      expect(r.statusCode, `${metodo} ${url}`).toBe(404);
    }
    expect(
      JSON.stringify(
        (await owner.pool.query('select id, revogado_em from agentes order by id')).rows,
      ),
    ).toBe(antes);
    expect(
      Number((await owner.pool.query('select count(*) from codigos_registro')).rows[0].count),
    ).toBe(2);
    expect((await agenteA.batimento()).statusCode).toBe(200);
    // The attempt on an existing machine outside the portfolio is audited.
    const negados = await owner.pool.query(`select 1 from auditoria where acao = 'acesso_negado'`);
    expect(negados.rowCount).toBeGreaterThan(0);
  });

  it('the manager (all customers) can use them', async () => {
    for (const [metodo, url] of rotas(maquinaA.id)) {
      const r = await t.app.inject({
        method: metodo,
        url,
        payload: metodo === 'POST' ? {} : undefined,
        cookies: gestor,
        headers: { origin: 'http://localhost:5173' },
      });
      expect(r.statusCode, `${metodo} ${url}`).toBeLessThan(300);
    }
  });
});

describe('customers never see the agent', () => {
  it('a customer user gets 404 for every team route about the agent, on its own machine too', async () => {
    await agenteA.inventario();
    for (const id of [maquinaA.id, maquinaB.id]) {
      for (const [metodo, url] of [
        ['GET', `/api/maquinas/${id}/agente`],
        ['GET', `/api/maquinas/${id}/inventario`],
        ['POST', `/api/maquinas/${id}/agente/codigo`],
        ['DELETE', `/api/maquinas/${id}/agente/codigo`],
        ['POST', `/api/maquinas/${id}/agente/revogar`],
      ] as const) {
        const r = await t.app.inject({
          method: metodo,
          url,
          payload: metodo === 'POST' ? {} : undefined,
          cookies: clienteA.cookies,
          headers: { origin: 'http://localhost:5173' },
        });
        expect(r.statusCode, `${metodo} ${url}`).toBe(404);
        expect(r.body).toBe(JSON.stringify({ mensagem: 'Não encontramos o que você procurou.' }));
      }
    }
  });

  it('in the database the customer role context reads no row of the four agent tables', async () => {
    await agenteA.inventario();
    await gerarCodigo(t.app, tecnicoA, maquinaA.id);
    for (const tabela of ['agentes', 'codigos_registro', 'inventario_snapshot']) {
      const n = await comoApp(clienteA.usuario.id, async (tx) =>
        Number(
          (await tx.execute<{ n: string }>(sql.raw(`select count(*) n from ${tabela}`))).rows[0]?.n,
        ),
      );
      expect(n, tabela).toBe(0);
    }
    const erro = await erroDoBanco(
      comoApp(clienteA.usuario.id, (tx) => tx.execute(sql`select * from tentativas_registro`)),
    );
    expect(erro).toContain('permission denied');
  });

  it('the portal shows the customer only Online or Offline, never the inventory, the MAC, the version or the fingerprint', async () => {
    await agenteA.inventario();
    const lista = await get(t.app, '/api/portal/maquinas', clienteA.cookies);
    expect(lista.statusCode).toBe(200);
    expect(lista.json()[0].status).toBe('Online');
    await owner.pool.query(`update maquinas set ultimo_contato_em = now() - interval '20 minutes'`);
    const depois = await get(t.app, `/api/portal/maquinas/${maquinaA.id}`, clienteA.cookies);
    expect(depois.json().status).toBe('Offline');
    for (const r of [lista, depois]) {
      expect(r.body).not.toContain('AA:BB:CC');
      expect(r.body).not.toContain('Google Chrome');
      expect(r.body).not.toContain('0.1.0');
      expect(r.body).not.toContain('cba_');
    }
  });
});

describe('the application role in the database', () => {
  const comoTecnicoA = async () => {
    const u = await owner.pool.query(
      `select u.id from usuarios u join usuario_carteira c on c.usuario_id = u.id where c.cliente_id = $1`,
      [a.id],
    );
    return u.rows[0].id as string;
  };

  it('cannot insert, update or delete in the agent tables', async () => {
    const id = await comoTecnicoA();
    const comandos = [
      `insert into agentes (maquina_id, cliente_id, token_hash, impressao_hash, versao) values ('${maquinaA.id}', '${a.id}', '${'1'.repeat(64)}', '${'1'.repeat(64)}', 'x')`,
      `update agentes set versao = 'hack'`,
      `delete from agentes`,
      `insert into codigos_registro (maquina_id, cliente_id, codigo_hash, gerado_por_id, expira_em) values ('${maquinaA.id}', '${a.id}', '${'2'.repeat(64)}', '${id}', now() + interval '1 day')`,
      `update codigos_registro set expira_em = now() + interval '10 years'`,
      `delete from codigos_registro`,
      `insert into inventario_snapshot (maquina_id, cliente_id, agente_id, chave_envio, dados, dados_hash, coletado_em) select maquina_id, cliente_id, id, gen_random_uuid(), '{}', 'x', now() from agentes limit 1`,
      `update inventario_snapshot set dados = '{}'`,
      `delete from inventario_snapshot`,
      `insert into tentativas_registro (ip) values ('10.0.0.1')`,
      `delete from tentativas_registro`,
      `update maquinas set campos_coletados = array['serial']`,
      `update maquinas set status_agente = 'sem_agente'`,
    ];
    for (const c of comandos) {
      await agenteA.inventario();
      const erro = await erroDoBanco(comoApp(id, (tx) => tx.execute(sql.raw(c))));
      expect(erro, c).toMatch(/permission denied|row-level security|somente_leitura/);
    }
  });

  it('cannot read the hashes, even a team user with every permission', async () => {
    const id = await comoTecnicoA();
    for (const consulta of [
      'select token_hash from agentes',
      'select impressao_hash from agentes',
      'select * from agentes',
      'select codigo_hash from codigos_registro',
      'select * from codigos_registro',
      'select dados_hash from inventario_snapshot',
    ]) {
      const erro = await erroDoBanco(comoApp(id, (tx) => tx.execute(sql.raw(consulta))));
      expect(erro, consulta).toContain('permission denied');
    }
  });

  it('cannot call the internal functions, and the team functions refuse a machine outside the portfolio', async () => {
    const id = await comoTecnicoA();
    const interna = await erroDoBanco(
      comoApp(id, (tx) =>
        tx.execute(sql`select agente_resolver(${'1'.repeat(64)}, ${'1'.repeat(64)})`),
      ),
    );
    expect(interna).toContain('permission denied');
    // Technician of A, machine of B: refused by the function itself, not only by the API.
    const fora = await erroDoBanco(
      comoApp(id, (tx) =>
        tx.execute(sql`select agente_gerar_codigo(${maquinaB.id}::uuid, ${'3'.repeat(64)})`),
      ),
    );
    expect(fora).toContain('sem_permissao');
    const revogar = await erroDoBanco(
      comoApp(id, (tx) => tx.execute(sql`select agente_revogar(${maquinaB.id}::uuid)`)),
    );
    expect(revogar).toContain('sem_permissao');
    // A customer user, even on its own customer's machine.
    const cliente = await erroDoBanco(
      comoApp(clienteA.usuario.id, (tx) =>
        tx.execute(sql`select agente_gerar_codigo(${maquinaA.id}::uuid, ${'4'.repeat(64)})`),
      ),
    );
    expect(cliente).toContain('sem_permissao');
    // Without any user.
    const anonimo = await erroDoBanco(
      comoApp(null, (tx) => tx.execute(sql`select agente_revogar(${maquinaA.id}::uuid)`)),
    );
    expect(anonimo).toContain('sem_permissao');
  });

  it('the inventory function refuses a key that is not on the list, even when called directly with a valid token', async () => {
    const erro = await erroDoBanco(
      comoApp(null, (tx) =>
        tx.execute(
          sql`select agente_inventario(${hashToken(agenteA.token ?? '')}, ${agenteA.impressao}, gen_random_uuid(), '{"processos": []}'::jsonb, 'h', now())`,
        ),
      ),
    );
    expect(erro).toContain('inventario_chave_desconhecida');
    expect(await contar('inventario_snapshot', maquinaA.id)).toBe(0);
  });
});
