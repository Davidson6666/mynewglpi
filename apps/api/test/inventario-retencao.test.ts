// Stage 5, step 3: retention of the inventory (docs/etapa-5.md, approved by David on 2026-10-23). The only way
// to remove an inventory snapshot is the database function inventario_retencao(). It keeps the latest snapshot of
// every machine, audits every run (totals only), refuses to run the scheduled kind twice within 23 hours, and
// the team sees the result. Short periods are used here because the test database is marked as a test one.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { executarTarefas } from '../src/chamados/tarefas.js';
import { TelegramFalso } from '../src/chamados/telegram.js';
import { auditoria } from '../src/db/schema.js';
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
  limparBanco,
  owner,
  sistema,
} from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste({
    config: {
      LIMITE_PUBLICO_POR_MIN: 5000,
      LIMITE_AGENTE_POR_MIN: 5000,
      INVENTARIO_RETENCAO_DIAS: 150,
    },
  });
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let cliente: Cliente;
let maquinaA: { id: string };
let maquinaB: { id: string };
let agenteA: AgenteFalso;
let agenteB: AgenteFalso;
let admin: { usuario: { id: string }; cookies: Cookies };
let gestor: Cookies;
let tecnico: Cookies;

beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  maquinaA = await criarMaquina(cliente, { nome: 'PC-A' });
  maquinaB = await criarMaquina(cliente, { nome: 'PC-B' });
  admin = await usuarioLogado(t.app, { perfis: ['admin'] });
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [cliente.id] })).cookies;
  agenteA = new AgenteFalso(t.app, 'a'.repeat(64));
  await agenteA.registrarOuFalhar(await gerarCodigo(t.app, admin.cookies, maquinaA.id));
  agenteB = new AgenteFalso(t.app, 'b'.repeat(64));
  await agenteB.registrarOuFalhar(await gerarCodigo(t.app, admin.cookies, maquinaB.id));
});

/** Sends \`idades.length\` different inventories and makes the snapshots as old as asked (oldest first), in days. */
async function historico(
  agente: AgenteFalso,
  maquinaId: string,
  idades: number[],
): Promise<string[]> {
  for (let i = 0; i < idades.length; i++) {
    const inv = inventarioExemplo();
    inv.software.push({
      nome: `Programa ${maquinaId.slice(0, 4)}-${i}`,
      versao: '1',
      editor: null,
    });
    expect((await agente.inventario(inv)).json()).toEqual({ gravado: true });
  }
  const linhas = (
    await owner.pool.query(
      'select id from inventario_snapshot where maquina_id = $1 order by recebido_em, id',
      [maquinaId],
    )
  ).rows as { id: string }[];
  for (let i = 0; i < idades.length; i++) {
    await owner.pool.query(
      `update inventario_snapshot set recebido_em = now() - make_interval(days => $1) where id = $2`,
      [idades[i], linhas[i]!.id],
    );
  }
  return linhas.map((l) => l.id);
}

const agendada = (prazo: number, lote = 500, maxLotes = 100) =>
  sistema.pool
    .query('select inventario_retencao($1::integer, $2, $3::integer, $4::integer) as r', [
      prazo,
      'agendada',
      lote,
      maxLotes,
    ])
    .then((r) => r.rows[0].r as number | null);
const manual = (prazo: number, lote = 500, maxLotes = 100) =>
  comoApp(admin.usuario.id, (tx) =>
    tx.execute(
      sql`select inventario_retencao(${prazo}::integer, 'manual', ${lote}::integer, ${maxLotes}::integer) as r`,
    ),
  ).then((r) => (r.rows[0] as { r: number | null }).r);
const restantes = async (maquinaId?: string) =>
  (
    await owner.pool.query(
      `select id from inventario_snapshot ${maquinaId ? `where maquina_id = '${maquinaId}'` : ''} order by recebido_em, id`,
    )
  ).rows.map((r) => r.id as string);
const auditorias = async () =>
  (await owner.db.select().from(auditoria).where(eq(auditoria.acao, 'retencao_executada'))).sort(
    (a, b) => a.ocorridoEm.getTime() - b.ocorridoEm.getTime(),
  );
const contar = async (tabela: string) =>
  Number((await owner.pool.query(`select count(*) from ${tabela}`)).rows[0].count);

// ---------- What it removes and what it keeps ----------

describe('what the retention removes', () => {
  it('removes the snapshots received before the period, keeps the newer ones and the latest of each machine', async () => {
    const a = await historico(agenteA, maquinaA.id, [400, 300, 200, 100, 10]);
    const b = await historico(agenteB, maquinaB.id, [500, 450]);
    expect(await agendada(150)).toBe(4);
    // Machine A: the three older than 150 days go; B: the older of its two goes, the latest stays even though it is old.
    expect(await restantes(maquinaA.id)).toEqual([a[3], a[4]]);
    expect(await restantes(maquinaB.id)).toEqual([b[1]]);
  });

  it('keeps the latest snapshot of a machine even when it is far older than the period', async () => {
    const [unico] = await historico(agenteA, maquinaA.id, [1000]);
    expect(await agendada(30)).toBe(0);
    expect(await restantes(maquinaA.id)).toEqual([unico]);
    expect(await manual(30)).toBe(0);
    expect(await restantes(maquinaA.id)).toEqual([unico]);
  });

  it('removes nothing when every snapshot is inside the period', async () => {
    const todos = await historico(agenteA, maquinaA.id, [20, 15, 10, 5, 1]);
    expect(await agendada(30)).toBe(0);
    expect(await restantes(maquinaA.id)).toEqual(todos);
  });

  it('does not touch the machine history (eventos_maquina) nor any other table', async () => {
    await historico(agenteA, maquinaA.id, [400, 300, 200, 100, 10]);
    await historico(agenteB, maquinaB.id, [500, 450]);
    const tabelas = [
      'eventos_maquina',
      'agentes',
      'maquinas',
      'codigos_registro',
      'clientes',
      'usuarios',
      'unidades',
      'chamados',
    ];
    const antes: Record<string, number> = {};
    for (const x of tabelas) antes[x] = await contar(x);
    await manual(150);
    for (const x of tabelas) expect(await contar(x), x).toBe(antes[x]);
    // The only other table that changes is the audit, by one row.
    expect(await auditorias()).toHaveLength(1);
  });

  it('works in batches: a run removes at most batch size x number of batches, the next run goes on', async () => {
    await historico(agenteA, maquinaA.id, [90, 80, 70, 60, 50, 40, 2]);
    expect(await agendada(30, 2, 1)).toBe(2);
    expect(await restantes(maquinaA.id)).toHaveLength(5);
    // Scheduled again at once: the 23-hour guard answers; by hand it goes on.
    expect(await manual(30, 2, 1)).toBe(2);
    expect(await manual(30, 2, 10)).toBe(2);
    expect(await restantes(maquinaA.id)).toHaveLength(1);
    expect(await manual(30, 2, 10)).toBe(0);
  });

  it('removes the oldest first', async () => {
    const ids = await historico(agenteA, maquinaA.id, [60, 90, 70, 2]);
    // Ages are not in the order they were received: the oldest by date is the one with 90 days.
    expect(await manual(30, 1, 1)).toBe(1);
    expect(await restantes(maquinaA.id)).not.toContain(ids[1]);
    expect(await restantes(maquinaA.id)).toHaveLength(3);
  });
});

// ---------- The audit ----------

describe('the audit of a run', () => {
  it('is one row, with the totals, the period and the origin, and nothing of the inventory', async () => {
    await historico(agenteA, maquinaA.id, [400, 300, 200, 100, 10]);
    await historico(agenteB, maquinaB.id, [500, 450]);
    await agendada(150);
    const [linha] = await auditorias();
    expect(await auditorias()).toHaveLength(1);
    expect(linha?.detalhes).toEqual({ total_removido: 4, prazo_dias: 150, origem: 'agendada' });
    expect(linha?.usuarioId).toBeNull();
    expect(linha?.entidade).toBe('inventario_snapshot');
    expect(linha?.clienteId).toBeNull();
    const texto = JSON.stringify(linha);
    for (const dado of ['Programa', 'PC-A', 'SN-EXEMPLO', 'maria.financeiro', 'Windows', 'AA:BB'])
      expect(texto).not.toContain(dado);
  });

  it('a run by hand records who ran it', async () => {
    await historico(agenteA, maquinaA.id, [400, 10]);
    await manual(150);
    const [linha] = await auditorias();
    expect(linha?.usuarioId).toBe(admin.usuario.id);
    expect(linha?.detalhes).toEqual({ total_removido: 1, prazo_dias: 150, origem: 'manual' });
  });

  it('a run that removes nothing is audited too (total 0)', async () => {
    await agendada(150);
    expect((await auditorias())[0]?.detalhes).toEqual({
      total_removido: 0,
      prazo_dias: 150,
      origem: 'agendada',
    });
  });
});

// ---------- The 23-hour guard of the scheduled run ----------

describe('the scheduled run happens at most once every 23 hours (the guard is in the database)', () => {
  it('the second call within 23 hours removes nothing; the call after 23 hours runs. Dates are set in the audit, not read from the clock', async () => {
    await historico(agenteA, maquinaA.id, [400, 300, 2]);
    expect(await agendada(150)).toBe(2); // first run
    expect(await auditorias()).toHaveLength(1);

    // New expired snapshots appear after the first run.
    await historico(agenteB, maquinaB.id, [500, 450, 2]);
    expect(await restantes(maquinaB.id)).toHaveLength(3);

    // Immediately again: nothing is removed, nothing is audited.
    expect(await agendada(150)).toBeNull();
    expect(await restantes(maquinaB.id)).toHaveLength(3);
    expect(await auditorias()).toHaveLength(1);

    // The first run is made to have happened 22 hours ago: still inside the guard.
    await owner.pool.query(
      `update auditoria set ocorrido_em = now() - interval '22 hours' where acao = 'retencao_executada'`,
    );
    expect(await agendada(150)).toBeNull();
    expect(await restantes(maquinaB.id)).toHaveLength(3);
    expect(await auditorias()).toHaveLength(1);

    // 24 hours ago: the guard is over and the run happens.
    await owner.pool.query(
      `update auditoria set ocorrido_em = now() - interval '24 hours' where acao = 'retencao_executada'`,
    );
    expect(await agendada(150)).toBe(2);
    expect(await restantes(maquinaB.id)).toHaveLength(1);
    expect(await auditorias()).toHaveLength(2);

    // ...and the guard starts over from this run.
    expect(await agendada(150)).toBeNull();
    expect(await auditorias()).toHaveLength(2);
  });

  it('a run by hand is never blocked by the guard, and does not count for it', async () => {
    await historico(agenteA, maquinaA.id, [400, 300, 2]);
    expect(await manual(150)).toBe(2);
    // The scheduled run is still free: only a scheduled run starts the guard.
    await historico(agenteB, maquinaB.id, [500, 450, 2]);
    expect(await agendada(150)).toBe(2);
    expect(await manual(150)).toBe(0);
    expect(await auditorias()).toHaveLength(3);
  });
});

// ---------- The job and the team's screens ----------

describe('the scheduled job', () => {
  const dependencias = (dias?: number) => ({
    db: sistema.db,
    telegram: new TelegramFalso(),
    appUrl: 'https://chamados.exemplo',
    maxTentativas: 5,
    retencaoInventarioDias: dias,
  });

  it('runs the retention once, with the period of the configuration, and is harmless every minute', async () => {
    await historico(agenteA, maquinaA.id, [400, 300, 2]);
    await executarTarefas(dependencias(150));
    expect(await restantes(maquinaA.id)).toHaveLength(1);
    await executarTarefas(dependencias(150));
    await executarTarefas(dependencias(150));
    expect(await auditorias()).toHaveLength(1);
  });

  it('does nothing when the period is not given (the job is off)', async () => {
    await historico(agenteA, maquinaA.id, [400, 300, 2]);
    await executarTarefas(dependencias());
    expect(await restantes(maquinaA.id)).toHaveLength(3);
    expect(await auditorias()).toHaveLength(0);
  });
});

describe('what the team sees and who runs it', () => {
  it('the manager and the administrator see the period (provisional), the minimum and the latest runs, newest first', async () => {
    await historico(agenteA, maquinaA.id, [400, 300, 2]);
    await agendada(150);
    await owner.pool.query(
      `update auditoria set ocorrido_em = now() - interval '25 hours' where acao = 'retencao_executada'`,
    );
    await manual(150);
    for (const cookies of [gestor, admin.cookies]) {
      const r = await get(t.app, '/api/inventario/retencao', cookies);
      expect(r.statusCode).toBe(200);
      const j = r.json();
      expect(j).toMatchObject({ prazoDias: 150, provisorio: true, minimoDias: 30 });
      expect(j.execucoes).toHaveLength(2);
      expect(j.execucoes.map((e: { origem: string }) => e.origem)).toEqual(['manual', 'agendada']);
      expect(j.execucoes[1]).toMatchObject({ totalRemovido: 2, prazoDias: 150 });
      expect(JSON.stringify(j)).not.toContain('Programa');
    }
  });

  it('only an administrator runs it by hand: the manager, a technician and a customer are refused and nothing is removed', async () => {
    await historico(agenteA, maquinaA.id, [400, 300, 2]);
    const cliente2 = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [cliente.id],
      unidades: [{ clienteId: cliente.id, unidadeId: cliente.unidadeId }],
    });
    for (const cookies of [gestor, tecnico, cliente2.cookies]) {
      const r = await post(t.app, '/api/inventario/retencao', {}, cookies);
      // The team is refused with 403; a customer user gets 404 on every team route (the project's rule).
      expect(cookies === cliente2.cookies ? [403, 404] : [403]).toContain(r.statusCode);
    }
    expect(await restantes(maquinaA.id)).toHaveLength(3);
    expect(await auditorias()).toHaveLength(0);
    const ok = await post(t.app, '/api/inventario/retencao', {}, admin.cookies);
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ removidos: 2 });
    expect(await restantes(maquinaA.id)).toHaveLength(1);
  });

  it('a technician and a customer do not see the runs', async () => {
    const cliente2 = await usuarioLogadoCliente();
    for (const cookies of [tecnico, cliente2]) {
      expect([403, 404]).toContain(
        (await get(t.app, '/api/inventario/retencao', cookies)).statusCode,
      );
    }
  });

  it('after a run the record still shows the latest inventory (and an earlier one is gone)', async () => {
    await historico(agenteA, maquinaA.id, [20, 15, 10, 5, 1]);
    expect(await manual(7)).toBe(3);
    const r = await get(t.app, `/api/maquinas/${maquinaA.id}/inventario`, admin.cookies);
    expect(r.statusCode).toBe(200);
    const nomes = (r.json().inventario.dados.software as { nome: string }[]).map((s) => s.nome);
    expect(nomes).toContain(`Programa ${maquinaA.id.slice(0, 4)}-4`);
    expect(await restantes(maquinaA.id)).toHaveLength(2);
  });

  it('the next collection of the agent after a run still works (the latest snapshot was kept, so the comparison holds)', async () => {
    await historico(agenteA, maquinaA.id, [400, 300, 2]);
    await manual(150);
    // The same content as the latest snapshot: not stored again.
    const inv = inventarioExemplo();
    inv.software.push({ nome: `Programa ${maquinaA.id.slice(0, 4)}-2`, versao: '1', editor: null });
    expect((await agenteA.inventario(inv)).json()).toEqual({ gravado: false });
    // A change: stored.
    inv.software.push({ nome: 'Novo', versao: '1', editor: null });
    expect((await agenteA.inventario(inv)).json()).toEqual({ gravado: true });
  });

  async function usuarioLogadoCliente() {
    return (
      await usuarioLogado(t.app, {
        perfis: ['cliente'],
        clientes: [cliente.id],
        unidades: [{ clienteId: cliente.id, unidadeId: cliente.unidadeId }],
      })
    ).cookies;
  }
});
