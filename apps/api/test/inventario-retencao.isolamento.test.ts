// MANDATORY isolation tests for the retention of the inventory (stage 5, step 3). Who may call the function, what the
// roles may not do to the history table, the minimum period outside a test database (and why a session setting
// cannot lower it), the invalid parameters, and the rule of the audit details. Nothing here may remove a snapshot.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { criarAppTeste, usuarioLogado, type AppTeste } from './helpers/app.js';
import { AgenteFalso, gerarCodigo, inventarioExemplo } from './helpers/agente-falso.js';
import {
  comoApp,
  criarCliente,
  criarMaquina,
  encerrarConexoes,
  erroDoBanco,
  limparBanco,
  owner,
  sistema,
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

let ids: { admin: string; gestor: string; tecnico: string; cliente: string };
let maquina: { id: string };

beforeEach(async () => {
  await limparBanco();
  const c = await criarCliente('Hospital A');
  maquina = await criarMaquina(c, { nome: 'PC-A' });
  const admin = await usuarioLogado(t.app, { perfis: ['admin'] });
  const gestor = await usuarioLogado(t.app, { perfis: ['gestor'] });
  const tecnico = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [c.id] });
  const cli = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [c.id],
    unidades: [{ clienteId: c.id, unidadeId: c.unidadeId }],
  });
  ids = {
    admin: admin.usuario.id,
    gestor: gestor.usuario.id,
    tecnico: tecnico.usuario.id,
    cliente: cli.usuario.id,
  };
  // Two old snapshots and one recent: a run with a valid period WOULD remove one.
  const agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, admin.cookies, maquina.id));
  for (let i = 0; i < 3; i++) {
    const inv = inventarioExemplo();
    inv.software.push({ nome: `P${i}`, versao: '1', editor: null });
    await agente.inventario(inv);
  }
  const linhas = (
    await owner.pool.query('select id from inventario_snapshot order by recebido_em, id')
  ).rows as { id: string }[];
  await owner.pool.query(
    `update inventario_snapshot set recebido_em = now() - interval '300 days' where id = $1`,
    [linhas[0]!.id],
  );
  await owner.pool.query(
    `update inventario_snapshot set recebido_em = now() - interval '200 days' where id = $1`,
    [linhas[1]!.id],
  );
});

const snapshots = async () =>
  Number((await owner.pool.query('select count(*) from inventario_snapshot')).rows[0].count);
const auditorias = async () =>
  Number(
    (await owner.pool.query(`select count(*) from auditoria where acao = 'retencao_executada'`))
      .rows[0].count,
  );
const mensagem = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    const causa = (e as { cause?: { message?: string } }).cause;
    return causa?.message ?? (e as Error).message;
  }
  throw new Error('expected the call to fail');
};
const agendada = (...args: unknown[]) =>
  sistema.pool.query('select inventario_retencao($1::integer, $2, $3::integer, $4::integer)', [
    args[0],
    // "undefined" means "not given"; a null must reach the function as a null.
    args[1] === undefined ? 'agendada' : args[1],
    args[2] === undefined ? 500 : args[2],
    args[3] === undefined ? 100 : args[3],
  ]);
const manualComo = (usuarioId: string | null, prazo: number) =>
  comoApp(usuarioId, (tx) =>
    tx.execute(sql`select inventario_retencao(${prazo}::integer, 'manual')`),
  );
async function nada() {
  expect(await snapshots()).toBe(3);
  expect(await auditorias()).toBe(0);
}

/** The database is made a PRODUCTION one for the length of a check, and put back as a test one. */
async function emProducao<T>(fn: () => Promise<T>): Promise<T> {
  await owner.pool.query(
    `update ambiente_do_banco set valor = 'producao' where chave = 'ambiente'`,
  );
  try {
    return await fn();
  } finally {
    await owner.pool.query(`update ambiente_do_banco set valor = 'teste' where chave = 'ambiente'`);
  }
}

describe('who can call the function', () => {
  it("the system role (the scheduled job) cannot run the 'manual' kind", async () => {
    expect(await mensagem(agendada(150, 'manual'))).toMatch(/sem_permissao/);
    await nada();
  });

  it("the application role cannot run the 'agendada' kind, not even for an administrator", async () => {
    const erro = await erroDoBanco(
      comoApp(ids.admin, (tx) =>
        tx.execute(sql`select inventario_retencao(150::integer, 'agendada')`),
      ),
    );
    expect(erro).toMatch(/sem_permissao/);
    await nada();
  });

  it("'manual' is refused to the manager, a technician, a customer user and a call with no user; an administrator is allowed", async () => {
    for (const quem of [ids.gestor, ids.tecnico, ids.cliente, null]) {
      expect(await erroDoBanco(manualComo(quem, 150)), String(quem)).toMatch(/sem_permissao/);
    }
    await nada();
    await manualComo(ids.admin, 150);
    // The two old snapshots go; the latest (recent) stays.
    expect(await snapshots()).toBe(1);
    expect(await auditorias()).toBe(1);
  });

  it('is closed to PUBLIC; only glpi_app and glpi_sistema may execute it', async () => {
    const r = await owner.pool.query(
      `select has_function_privilege('public', 'inventario_retencao(integer,text,integer,integer)', 'execute') as publico,
              has_function_privilege('glpi_app', 'inventario_retencao(integer,text,integer,integer)', 'execute') as app,
              has_function_privilege('glpi_sistema', 'inventario_retencao(integer,text,integer,integer)', 'execute') as sistema`,
    );
    expect(r.rows[0]).toEqual({ publico: false, app: true, sistema: true });
  });
});

describe('what the roles may not do', () => {
  it('neither the application role nor the system role can delete or update an inventory snapshot directly', async () => {
    for (const comando of [
      `delete from inventario_snapshot`,
      `update inventario_snapshot set recebido_em = now()`,
      `truncate inventario_snapshot`,
    ]) {
      expect(
        await erroDoBanco(comoApp(ids.admin, (tx) => tx.execute(sql.raw(comando)))),
        `app: ${comando}`,
      ).toMatch(/permission denied/);
      expect(await mensagem(sistema.pool.query(comando)), `sistema: ${comando}`).toMatch(
        /permission denied/,
      );
    }
    expect(await snapshots()).toBe(3);
  });

  it('the system role has no privilege on the history table at all (it only executes the function)', async () => {
    expect(await mensagem(sistema.pool.query('select * from inventario_snapshot'))).toMatch(
      /permission denied/,
    );
    expect(await mensagem(sistema.pool.query('select dados from inventario_snapshot'))).toMatch(
      /permission denied/,
    );
  });

  it('neither role has any privilege on the table that says which environment this is', async () => {
    for (const comando of [
      `select * from ambiente_do_banco`,
      `update ambiente_do_banco set valor = 'teste'`,
      `insert into ambiente_do_banco (chave, valor) values ('ambiente', 'teste')`,
      `delete from ambiente_do_banco`,
    ]) {
      expect(
        await erroDoBanco(comoApp(ids.admin, (tx) => tx.execute(sql.raw(comando)))),
        `app: ${comando}`,
      ).toMatch(/permission denied/);
      expect(await mensagem(sistema.pool.query(comando)), `sistema: ${comando}`).toMatch(
        /permission denied/,
      );
    }
  });

  it('a database made by the migrations is a PRODUCTION one, with exactly one row, until the test setup marks it', async () => {
    // Read by the global setup right after the migrations, before it marked this database as a test one.
    expect(inject('ambientePadraoDaMigracao')).toBe('producao');
  });

  it('the environment table accepts one row, and only the two known values', async () => {
    expect(
      await mensagem(owner.pool.query(`update ambiente_do_banco set valor = 'homologacao'`)),
    ).toMatch(/ambiente_do_banco_valores|violates check/);
    expect(
      await mensagem(
        owner.pool.query(`insert into ambiente_do_banco (chave, valor) values ('outra', 'teste')`),
      ),
    ).toMatch(/ambiente_do_banco_valores|violates check/);
    expect(
      await mensagem(
        owner.pool.query(
          `insert into ambiente_do_banco (chave, valor) values ('ambiente', 'teste')`,
        ),
      ),
    ).toMatch(/duplicate key|unique/);
  });
});

describe('the minimum period (30 days) outside a test database', () => {
  it('refuses 29 days and anything smaller, for both kinds, and removes and audits nothing', async () => {
    await emProducao(async () => {
      for (const dias of [29, 7, 1]) {
        expect(await mensagem(agendada(dias)), `agendada ${dias}`).toMatch(/retencao_prazo_minimo/);
        expect(await erroDoBanco(manualComo(ids.admin, dias)), `manual ${dias}`).toMatch(
          /retencao_prazo_minimo/,
        );
      }
    });
    await nada();
  });

  it('accepts 30 days and more', async () => {
    await emProducao(async () => {
      await agendada(30);
      await manualComo(ids.admin, 365);
    });
    // The snapshots are 300 and 200 days old: 30 days removed the older two (the latest stays), 365 removed nothing more.
    expect(await snapshots()).toBe(1);
    expect(await auditorias()).toBe(2);
  });

  it('a test database accepts a short period (and only because it is marked as a test one)', async () => {
    await manualComo(ids.admin, 1);
    expect(await snapshots()).toBe(1);
  });

  it('a session setting cannot lower the minimum: the application cannot declare the environment itself', async () => {
    await emProducao(async () => {
      const erro = await erroDoBanco(
        comoApp(ids.admin, async (tx) => {
          await tx.execute(sql`select set_config('app.ambiente', 'teste', false)`);
          await tx.execute(sql`select inventario_retencao(7::integer, 'manual')`);
        }),
      );
      expect(erro).toMatch(/retencao_prazo_minimo/);
    });
    await nada();
  });

  it('without the row of the environment the database counts as production (fail closed)', async () => {
    await owner.pool.query(`delete from ambiente_do_banco`);
    try {
      expect(await mensagem(agendada(7))).toMatch(/retencao_prazo_minimo/);
      await nada();
    } finally {
      await owner.pool.query(
        `insert into ambiente_do_banco (chave, valor) values ('ambiente', 'teste')`,
      );
    }
  });

  it('the minimum is the same number in the database and in the shared constant that the configuration uses', async () => {
    const { RETENCAO_INVENTARIO_MINIMO_DIAS } = await import('@glpi/shared');
    expect(RETENCAO_INVENTARIO_MINIMO_DIAS).toBe(30);
    await emProducao(async () => {
      expect(await mensagem(agendada(RETENCAO_INVENTARIO_MINIMO_DIAS - 1))).toMatch(
        /retencao_prazo_minimo/,
      );
      await agendada(RETENCAO_INVENTARIO_MINIMO_DIAS);
    });
  });
});

describe('invalid parameters', () => {
  it('are refused and nothing is removed or audited', async () => {
    const casos: unknown[][] = [
      [0, 'agendada'],
      [-5, 'agendada'],
      [36501, 'agendada'],
      [null, 'agendada'],
      [150, 'outra'],
      [150, null],
      [150, 'agendada', 0, 100],
      [150, 'agendada', 10001, 100],
      [150, 'agendada', 500, 0],
      [150, 'agendada', 500, 1001],
    ];
    for (const c of casos) {
      expect(await mensagem(agendada(...c)), JSON.stringify(c)).toMatch(
        /retencao_parametro_invalido/,
      );
    }
    await nada();
  });
});

describe('the rule of the audit details', () => {
  const inserir = (detalhes: object) =>
    owner.pool.query(
      `insert into auditoria (acao, entidade, detalhes) values ('retencao_executada', 'inventario_snapshot', $1::jsonb)`,
      [JSON.stringify(detalhes)],
    );

  it('accepts the three new keys as numbers and the two origins', async () => {
    await inserir({ total_removido: 3, prazo_dias: 30, origem: 'manual' });
    await inserir({ total_removido: 0, prazo_dias: 365, origem: 'agendada' });
    expect(await auditorias()).toBe(2);
  });

  it('refuses a total or a period that is not a number, an origin that is not one of the two, and any other key', async () => {
    for (const d of [
      { total_removido: '3', prazo_dias: 30, origem: 'manual' },
      { total_removido: 3, prazo_dias: '30', origem: 'manual' },
      { total_removido: 3, prazo_dias: 30, origem: 'outra' },
      { total_removido: 3, prazo_dias: 30, origem: 5 },
      { total_removido: 3, prazo_dias: 30, origem: 'manual', software: ['Chrome'] },
      { inventario: 'x' },
    ]) {
      expect(await mensagem(inserir(d)), JSON.stringify(d)).toMatch(
        /auditoria_detalhes_chaves|violates check/,
      );
    }
    expect(await auditorias()).toBe(0);
  });

  it('the old rules are intact: a sensitive field still cannot carry a value', async () => {
    const erro = await mensagem(
      owner.pool.query(
        `insert into auditoria (acao, detalhes) values ('maquina_alterada', '{"alteracoes":[{"campo":"anydesk_id","antes":"1","depois":"2"}]}'::jsonb)`,
      ),
    );
    expect(erro).toMatch(/auditoria_detalhes_chaves|violates check/);
  });
});
