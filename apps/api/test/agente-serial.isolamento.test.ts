// MANDATORY isolation tests for the divergent serial alert (stage 5, step 3). The confirmation columns have
// ONE way in (maquina_confirmar_serial): the application role cannot write them, not even by setting the
// function's own mark; the owner cannot either, without that mark. A customer sees nothing of it, and a
// technician of another customer cannot read the alert nor confirm it.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  criarAppTeste,
  get,
  post,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import { AgenteFalso, gerarCodigo, inventarioExemplo } from './helpers/agente-falso.js';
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
let tecnicoA: { usuario: { id: string }; cookies: Cookies };
let tecnicoB: Cookies;
let gestor: Cookies;
let clienteA: { usuario: { id: string }; cookies: Cookies };

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  maquinaA = await criarMaquina(a, { nome: 'PC-A', serial: 'DIGITADO-A' });
  tecnicoA = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] });
  tecnicoB = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [b.id] })).cookies;
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  clienteA = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
  });
  const agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, tecnicoA.cookies, maquinaA.id));
  const inv = inventarioExemplo();
  inv.maquina.numeroSerie = 'SN-COLETADO-A';
  expect((await agente.inventario(inv)).statusCode).toBe(200);
});

const maquina = async () =>
  (await owner.pool.query('select * from maquinas where id = $1', [maquinaA.id])).rows[0];

// The confirmation columns, written with values that satisfy the table's CHECK.
const confirmar = (usuarioId: string) =>
  `update maquinas set serial_confirmado_digitado = 'DIGITADO-A', serial_confirmado_coletado = 'SN-COLETADO-A', serial_confirmado_em = now(), serial_confirmado_por_id = '${usuarioId}' where id = '${maquinaA.id}'`;

describe('the trigger on the new columns', () => {
  it('refuses a direct UPDATE by the application role, in every new column', async () => {
    const id = tecnicoA.usuario.id;
    const comandos = [
      confirmar(id),
      `update maquinas set serial_coletado = 'FALSO' where id = '${maquinaA.id}'`,
      `update maquinas set serial_confirmado_em = now() where id = '${maquinaA.id}'`,
      `update maquinas set serial_confirmado_digitado = 'x' where id = '${maquinaA.id}'`,
      `update maquinas set serial_confirmado_coletado = 'x' where id = '${maquinaA.id}'`,
      `update maquinas set serial_confirmado_por_id = '${id}' where id = '${maquinaA.id}'`,
      // Every machine of the customer, not only one.
      `update maquinas set serial_coletado = 'FALSO'`,
    ];
    for (const c of comandos) {
      const erro = await erroDoBanco(comoApp(id, (tx) => tx.execute(sql.raw(c))));
      expect(erro, c).toMatch(
        /somente_leitura|permission denied|row-level security|violates check/,
      );
    }
    const m = await maquina();
    expect(m.serial_confirmado_em).toBeNull();
    expect(m.serial_coletado).toBe('SN-COLETADO-A');
  });

  it("is not fooled when the application role sets the function's own mark by itself", async () => {
    const id = tecnicoA.usuario.id;
    const erro = await erroDoBanco(
      comoApp(id, async (tx) => {
        await tx.execute(sql`select set_config('app.confirmando_serial', 'on', true)`);
        await tx.execute(sql.raw(confirmar(id)));
      }),
    );
    expect(erro).toMatch(/somente_leitura/);
    expect((await maquina()).serial_confirmado_em).toBeNull();
  });

  it('refuses the OWNER too, unless the change goes through the function (its own mark)', async () => {
    const erro = await erroDoBanco(owner.pool.query(confirmar(tecnicoA.usuario.id)));
    expect(erro).toMatch(/somente_leitura/);
    expect((await maquina()).serial_confirmado_em).toBeNull();
  });

  it('lets the confirmation through when it goes through maquina_confirmar_serial', async () => {
    const r = await post(
      t.app,
      `/api/maquinas/${maquinaA.id}/agente/serial-confirmar`,
      {},
      tecnicoA.cookies,
    );
    expect(r.json()).toEqual({ confirmado: true });
    const m = await maquina();
    expect(m.serial_confirmado_em).not.toBeNull();
    expect(m.serial_confirmado_por_id).toBe(tecnicoA.usuario.id);
  });

  it('the mark does not outlive the function: a later UPDATE in the same session is refused again', async () => {
    const id = tecnicoA.usuario.id;
    const erro = await erroDoBanco(
      comoApp(id, async (tx) => {
        await tx.execute(sql`select maquina_confirmar_serial(${maquinaA.id}::uuid)`);
        await tx.execute(
          sql.raw(
            `update maquinas set serial_confirmado_em = now() - interval '1 day' where id = '${maquinaA.id}'`,
          ),
        );
      }),
    );
    expect(erro).toMatch(/somente_leitura|permission denied/);
  });

  it('the confirmation columns are all-or-nothing (the CHECK of the table)', async () => {
    const erro = await erroDoBanco(
      owner.pool.query(
        `select set_config('app.confirmando_serial', 'on', false); update maquinas set serial_confirmado_em = now() where id = '${maquinaA.id}'`,
      ),
    );
    expect(erro).toMatch(/serial_confirmado_completo|violates check/);
  });
});

// KNOWN LIMIT (docs/etapa-5.md, step 3): "the function does not switch its mark off after it ran" is an EQUIVALENT
// mutation. It is harmless only because the part of the trigger that refuses the application role does not look at
// the mark at all. If someone changes that part, the equivalence stops holding. These tests are the guard: they
// leave the mark ON, as a function that forgot to turn it off would, and then the application role tries to change
// EACH confirmation column on its own (the table's CHECK is satisfied: the confirmation is complete before and after).
describe('the equivalence of "the mark left on" holds only while the application role is refused on its own', () => {
  const colunas: [string, string][] = [
    ['serial_confirmado_digitado', "'OUTRO-DIGITADO'"],
    ['serial_confirmado_coletado', "'OUTRO-COLETADO'"],
    ['serial_confirmado_em', "now() - interval '1 day'"],
    // Another user than the one who confirmed (a change to the same value would be no change at all).
    [
      'serial_confirmado_por_id',
      '(select id from usuarios where id <> serial_confirmado_por_id order by id limit 1)',
    ],
  ];
  for (const [coluna, valor] of colunas) {
    it(`with the mark left on, the application role still cannot change ${coluna}`, async () => {
      const id = tecnicoA.usuario.id;
      await post(
        t.app,
        `/api/maquinas/${maquinaA.id}/agente/serial-confirmar`,
        {},
        tecnicoA.cookies,
      );
      const antes = await maquina();
      expect(antes.serial_confirmado_em).not.toBeNull();
      const erro = await erroDoBanco(
        comoApp(id, async (tx) => {
          await tx.execute(sql`select set_config('app.confirmando_serial', 'on', true)`);
          await tx.execute(
            sql.raw(`update maquinas set ${coluna} = ${valor} where id = '${maquinaA.id}'`),
          );
        }),
      );
      expect(erro, coluna).toMatch(/somente_leitura/);
      const depois = await maquina();
      expect(depois[coluna]).toEqual(antes[coluna]);
    });
  }
});

describe('who can call the function', () => {
  it('refuses a customer user, a technician of another customer, and a call with no user', async () => {
    for (const quem of [clienteA.usuario.id, null]) {
      const erro = await erroDoBanco(
        comoApp(quem, (tx) =>
          tx.execute(sql`select maquina_confirmar_serial(${maquinaA.id}::uuid)`),
        ),
      );
      expect(erro).toMatch(/sem_permissao|permission denied/);
    }
    const r = await post(
      t.app,
      `/api/maquinas/${maquinaA.id}/agente/serial-confirmar`,
      {},
      tecnicoB,
    );
    expect(r.statusCode).toBe(404);
    expect((await maquina()).serial_confirmado_em).toBeNull();
  });

  it('a technician of another customer cannot confirm through SQL either', async () => {
    const idB = (
      await owner.pool.query(
        `select u.id from usuarios u join usuario_carteira c on c.usuario_id = u.id where c.cliente_id = $1`,
        [b.id],
      )
    ).rows[0].id as string;
    const erro = await erroDoBanco(
      comoApp(idB, (tx) => tx.execute(sql`select maquina_confirmar_serial(${maquinaA.id}::uuid)`)),
    );
    expect(erro).toMatch(/sem_permissao/);
    expect((await maquina()).serial_confirmado_em).toBeNull();
  });

  it('the rule function and the confirmation are not open to PUBLIC', async () => {
    const r = await owner.pool.query(
      `select has_function_privilege('public', 'maquina_confirmar_serial(uuid)', 'execute') as confirmar,
              has_function_privilege('public', 'serial_divergente(text,text,text,text)', 'execute') as regra,
              has_function_privilege('glpi_app', 'maquina_confirmar_serial(uuid)', 'execute') as app_confirmar,
              has_function_privilege('glpi_sistema', 'maquina_confirmar_serial(uuid)', 'execute') as sistema_confirmar`,
    );
    expect(r.rows[0]).toEqual({
      confirmar: false,
      regra: false,
      app_confirmar: true,
      sistema_confirmar: false,
    });
  });
});

describe('who sees the alert', () => {
  it('a customer user gets 404 on the routes of the alert, on its own machine too, and nothing changes', async () => {
    for (const [metodo, url] of [
      ['GET', `/api/maquinas/${maquinaA.id}/agente`],
      ['POST', `/api/maquinas/${maquinaA.id}/agente/serial-confirmar`],
      ['GET', '/api/maquinas/serial-divergente'],
    ] as const) {
      const r = await t.app.inject({
        method: metodo,
        url,
        payload: metodo === 'POST' ? {} : undefined,
        cookies: clienteA.cookies,
        headers: { origin: 'http://localhost:5173' },
      });
      expect([403, 404], `${metodo} ${url}`).toContain(r.statusCode);
      expect(r.body).not.toContain('SN-COLETADO-A');
      expect(r.body).not.toContain('DIGITADO-A');
    }
    expect((await maquina()).serial_confirmado_em).toBeNull();
  });

  it('the portal shows the customer nothing about the serial or the alert', async () => {
    for (const url of ['/api/portal/maquinas', `/api/portal/maquinas/${maquinaA.id}`]) {
      const r = await get(t.app, url, clienteA.cookies);
      expect(r.body, url).not.toContain('SN-COLETADO-A');
      expect(r.body, url).not.toMatch(/serialColetado|serialDivergente|serialConfirmado|serial_/);
    }
  });

  it('in the database, the customer role reads no event of the alert', async () => {
    const r = await comoApp(clienteA.usuario.id, (tx) =>
      tx.execute(sql`select tipo from eventos_maquina where tipo = 'serial_divergente'`),
    );
    expect(r.rows).toHaveLength(0);
  });

  it('a technician of another customer does not see the machine in the list of the card; the manager does', async () => {
    expect((await get(t.app, '/api/maquinas/serial-divergente', tecnicoB)).json()).toEqual([]);
    const doGestor = (await get(t.app, '/api/maquinas/serial-divergente', gestor)).json();
    expect(doGestor).toHaveLength(1);
    expect(doGestor[0]).toMatchObject({
      id: maquinaA.id,
      digitado: 'DIGITADO-A',
      coletado: 'SN-COLETADO-A',
    });
    const doTecnicoA = (
      await get(t.app, '/api/maquinas/serial-divergente', tecnicoA.cookies)
    ).json();
    expect(doTecnicoA).toHaveLength(1);
  });

  it("the machine's agent route of another customer's technician is 404 and does not leak the serials", async () => {
    const r = await get(t.app, `/api/maquinas/${maquinaA.id}/agente`, tecnicoB);
    expect(r.statusCode).toBe(404);
    expect(r.body).not.toContain('SN-COLETADO-A');
  });
});
