// Stage 5, step 3: the alert of divergent serial (docs/etapa-5.md, approved by David on 2026-10-23).
// The agent's collected serial never replaces a typed one. When they differ the team is told, once per
// pair of serials, until someone confirms "the typed serial is the right one". Customers see nothing.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditoria, eventosMaquina, maquinas } from '../src/db/schema.js';
import {
  criarAppTeste,
  get,
  post,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import { AgenteFalso, gerarCodigo, inventarioExemplo } from './helpers/agente-falso.js';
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
let tecnico: Cookies;
beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  maquina = await criarMaquina(cliente, { nome: 'PC-FINANCEIRO', serial: 'DIGITADO-1' });
  ({ cookies: tecnico } = await usuarioLogado(t.app, {
    perfis: ['tecnico'],
    carteira: [cliente.id],
  }));
});

const eventosDivergentes = () =>
  owner.db
    .select()
    .from(eventosMaquina)
    .where(
      sql`${eventosMaquina.maquinaId} = ${maquina.id} and ${eventosMaquina.tipo} = 'serial_divergente'`,
    );
const maquinaAtual = async () =>
  (await owner.db.select().from(maquinas).where(eq(maquinas.id, maquina.id)))[0]!;

async function agenteRegistrado() {
  const agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, tecnico, maquina.id));
  return agente;
}

/** An inventory with this serial; `n` changes the software so that each one is a NEW version in the server. */
function comSerial(serial: string | null, n = 0) {
  const inv = inventarioExemplo();
  inv.maquina.numeroSerie = serial;
  for (let i = 0; i < n; i++)
    inv.software.push({ nome: `Programa ${i}`, versao: '1', editor: null });
  return inv;
}

const estadoDoAgente = async () =>
  (await get(t.app, `/api/maquinas/${maquina.id}/agente`, tecnico)).json();

// ---------- The pure rule ----------

describe('the rule that says "divergent" (serial_divergente)', () => {
  const casos: [string, [string | null, string | null, string | null, string | null], boolean][] = [
    ['equal', ['ABC123', 'ABC123', null, null], false],
    ['capitals do not count', ['ABC123', 'abc123', null, null], false],
    ['spaces at the ends do not count', ['  ABC123 ', 'abc123', null, null], false],
    ['really different', ['ABC123', 'ABC124', null, null], true],
    ['no typed serial', [null, 'ABC123', null, null], false],
    ['an empty typed serial is not a divergence', ['', 'ABC123', null, null], false],
    ['a typed serial of only spaces is not a divergence', ['   ', 'ABC123', null, null], false],
    ['no collected serial', ['ABC123', null, null, null], false],
    ['an empty collected serial is not a divergence', ['ABC123', '', null, null], false],
    ['a collected serial of only spaces is not a divergence', ['ABC123', '  ', null, null], false],
    ['nothing at all', [null, null, null, null], false],
    ['the pair was confirmed', ['A1', 'B2', 'A1', 'B2'], false],
    ['the collected serial changed after the confirmation', ['A1', 'B3', 'A1', 'B2'], true],
    ['the typed serial changed after the confirmation', ['A9', 'B2', 'A1', 'B2'], true],
  ];
  for (const [nome, [d, c, cd, cc], quer] of casos) {
    it(nome, async () => {
      const r = await owner.pool.query('select serial_divergente($1, $2, $3, $4) as r', [
        d,
        c,
        cd,
        cc,
      ]);
      expect(r.rows[0].r).toBe(quer);
    });
  }

  it('is IMMUTABLE: it reads no table, only its four arguments', async () => {
    const r = await owner.pool.query(
      `select provolatile, prosecdef from pg_proc where proname = 'serial_divergente'`,
    );
    expect(r.rows).toEqual([{ provolatile: 'i', prosecdef: false }]);
  });
});

// ---------- What the agent does to the record ----------

describe('a collected serial that differs from the typed one', () => {
  it('never replaces it, is remembered, writes ONE event with both values, and shows the alert', async () => {
    const agente = await agenteRegistrado();
    expect((await agente.inventario(comSerial('SN-OUTRO'))).statusCode).toBe(200);
    const m = await maquinaAtual();
    expect(m.serial).toBe('DIGITADO-1');
    expect(m.serialColetado).toBe('SN-OUTRO');
    expect(m.camposColetados).not.toContain('serial');
    const eventos = await eventosDivergentes();
    expect(eventos).toHaveLength(1);
    expect(eventos[0]?.autorId).toBeNull();
    expect(eventos[0]?.dadosNovos).toEqual({
      serial_digitado: 'DIGITADO-1',
      serial_coletado: 'SN-OUTRO',
    });
    expect((await estadoDoAgente()).serialDivergente).toEqual({
      digitado: 'DIGITADO-1',
      coletado: 'SN-OUTRO',
    });
  });

  it('the event is written once per pair of serials, not once per collection', async () => {
    const agente = await agenteRegistrado();
    for (let n = 0; n < 6; n++)
      expect((await agente.inventario(comSerial('SN-OUTRO', n))).json()).toEqual({ gravado: true });
    expect(await eventosDivergentes()).toHaveLength(1);
    // Another collected serial is another pair.
    await agente.inventario(comSerial('SN-NOVO', 7));
    expect(await eventosDivergentes()).toHaveLength(2);
    // Going back to a pair that already has its event writes nothing more.
    await agente.inventario(comSerial('SN-OUTRO', 8));
    await agente.inventario(comSerial('SN-NOVO', 9));
    expect(await eventosDivergentes()).toHaveLength(2);
  });

  it('capitals and spaces at the ends are not a divergence (no event, no alert)', async () => {
    const agente = await agenteRegistrado();
    await agente.inventario(comSerial('  digitado-1 '));
    expect(await eventosDivergentes()).toHaveLength(0);
    expect((await estadoDoAgente()).serialDivergente).toBeNull();
  });

  it('an empty collected serial changes nothing: no event, and the last collected one stays', async () => {
    const agente = await agenteRegistrado();
    await agente.inventario(comSerial('SN-OUTRO'));
    await agente.inventario(comSerial(null, 1));
    expect(await eventosDivergentes()).toHaveLength(1);
    expect((await maquinaAtual()).serialColetado).toBe('SN-OUTRO');
    expect((await maquinaAtual()).serial).toBe('DIGITADO-1');
  });

  it('with no typed serial the collected one is filled in as before, and there is nothing to alert', async () => {
    await owner.db.update(maquinas).set({ serial: null }).where(eq(maquinas.id, maquina.id));
    const agente = await agenteRegistrado();
    await agente.inventario(comSerial('SN-OUTRO'));
    const m = await maquinaAtual();
    expect(m.serial).toBe('SN-OUTRO');
    expect(m.serialColetado).toBe('SN-OUTRO');
    expect(m.camposColetados).toContain('serial');
    expect(await eventosDivergentes()).toHaveLength(0);
    expect((await estadoDoAgente()).serialDivergente).toBeNull();
  });

  it('an empty typed serial ("" or only spaces) is no divergence: no event and no alert', async () => {
    const agente = await agenteRegistrado();
    let n = 0;
    for (const vazio of ['', '   ']) {
      await owner.db.update(maquinas).set({ serial: vazio }).where(eq(maquinas.id, maquina.id));
      await agente.inventario(comSerial('SN-OUTRO', ++n));
      expect(await eventosDivergentes()).toHaveLength(0);
      expect((await estadoDoAgente()).serialDivergente).toBeNull();
    }
  });

  it('typing the collected serial by hand ends the alert by itself', async () => {
    const agente = await agenteRegistrado();
    await agente.inventario(comSerial('SN-OUTRO'));
    // Editing the serial is a management field: the manager does it.
    const { cookies: gestor } = await usuarioLogado(t.app, { perfis: ['gestor'] });
    const r = await t.app.inject({
      method: 'PATCH',
      url: `/api/maquinas/${maquina.id}`,
      payload: { serial: 'SN-OUTRO' },
      cookies: gestor,
      headers: { origin: 'http://localhost:5173' },
    });
    expect([200, 204]).toContain(r.statusCode);
    expect((await estadoDoAgente()).serialDivergente).toBeNull();
  });
});

// ---------- The confirmation ----------

describe('confirming "the typed serial is the right one"', () => {
  it('ends the alert, records who and when, audits without values, and replaces nothing', async () => {
    const agente = await agenteRegistrado();
    await agente.inventario(comSerial('SN-OUTRO'));
    const r = await post(t.app, `/api/maquinas/${maquina.id}/agente/serial-confirmar`, {}, tecnico);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ confirmado: true });

    const m = await maquinaAtual();
    expect(m.serial).toBe('DIGITADO-1');
    expect(m.serialColetado).toBe('SN-OUTRO');
    expect([m.serialConfirmadoDigitado, m.serialConfirmadoColetado]).toEqual([
      'DIGITADO-1',
      'SN-OUTRO',
    ]);
    expect(m.serialConfirmadoEm).toBeInstanceOf(Date);
    expect(m.serialConfirmadoPorId).not.toBeNull();

    const estado = await estadoDoAgente();
    expect(estado.serialDivergente).toBeNull();
    expect(estado.serialConfirmado).toMatchObject({ em: expect.any(String) });

    // Audit: the existing action, only the field name, never a serial.
    const linhas = await owner.db
      .select()
      .from(auditoria)
      .where(eq(auditoria.entidadeId, maquina.id));
    const confirmacao = linhas.filter(
      (a) =>
        a.acao === 'maquina_alterada' &&
        (a.detalhes as { campo?: string })?.campo === 'serial_divergente_confirmado',
    );
    expect(confirmacao).toHaveLength(1);
    expect(confirmacao[0]?.detalhes).toEqual({ campo: 'serial_divergente_confirmado' });
    expect(JSON.stringify(linhas)).not.toContain('SN-OUTRO');
    expect(JSON.stringify(linhas)).not.toContain('DIGITADO-1');
    // No second event: the history is not written by the confirmation.
    expect(await eventosDivergentes()).toHaveLength(1);
  });

  it('a second confirmation has nothing to confirm and writes nothing', async () => {
    const agente = await agenteRegistrado();
    await agente.inventario(comSerial('SN-OUTRO'));
    await post(t.app, `/api/maquinas/${maquina.id}/agente/serial-confirmar`, {}, tecnico);
    const r = await post(t.app, `/api/maquinas/${maquina.id}/agente/serial-confirmar`, {}, tecnico);
    expect(r.json()).toEqual({ confirmado: false });
    const n = await owner.pool.query(
      `select count(*)::int as n from auditoria where acao = 'maquina_alterada' and detalhes ->> 'campo' = 'serial_divergente_confirmado'`,
    );
    expect(n.rows[0].n).toBe(1);
  });

  it('with no divergence there is nothing to confirm', async () => {
    const agente = await agenteRegistrado();
    await agente.inventario(comSerial('DIGITADO-1'));
    const r = await post(t.app, `/api/maquinas/${maquina.id}/agente/serial-confirmar`, {}, tecnico);
    expect(r.json()).toEqual({ confirmado: false });
    expect((await maquinaAtual()).serialConfirmadoEm).toBeNull();
  });

  it('the alert comes back when the agent collects ANOTHER serial, with a new event', async () => {
    const agente = await agenteRegistrado();
    await agente.inventario(comSerial('SN-OUTRO'));
    await post(t.app, `/api/maquinas/${maquina.id}/agente/serial-confirmar`, {}, tecnico);
    await agente.inventario(comSerial('SN-OUTRO', 1)); // the same pair again: still confirmed
    expect((await estadoDoAgente()).serialDivergente).toBeNull();
    await agente.inventario(comSerial('SN-TERCEIRO', 2));
    expect((await estadoDoAgente()).serialDivergente).toEqual({
      digitado: 'DIGITADO-1',
      coletado: 'SN-TERCEIRO',
    });
    expect(await eventosDivergentes()).toHaveLength(2);
  });

  it('needs the permission to edit machines', async () => {
    const agente = await agenteRegistrado();
    await agente.inventario(comSerial('SN-OUTRO'));
    const { cookies } = await usuarioLogado(t.app, {
      perfis: ['tecnico'],
      carteira: [cliente.id],
      individuais: [{ permissao: 'editar_maquinas', concedida: false }],
    });
    const r = await post(t.app, `/api/maquinas/${maquina.id}/agente/serial-confirmar`, {}, cookies);
    expect(r.statusCode).toBe(403);
    expect((await maquinaAtual()).serialConfirmadoEm).toBeNull();
    expect((await estadoDoAgente()).serialDivergente).not.toBeNull();
  });
});

// ---------- The card of the panel ----------

describe('the list for the card of the panel', () => {
  it('lists the machines with a divergent serial, and drops them when they are confirmed', async () => {
    const agente = await agenteRegistrado();
    expect((await get(t.app, '/api/maquinas/serial-divergente', tecnico)).json()).toEqual([]);
    await agente.inventario(comSerial('SN-OUTRO'));
    const lista = (await get(t.app, '/api/maquinas/serial-divergente', tecnico)).json();
    expect(lista).toEqual([
      {
        id: maquina.id,
        nome: 'PC-FINANCEIRO',
        clienteId: cliente.id,
        clienteNome: 'Hospital A',
        digitado: 'DIGITADO-1',
        coletado: 'SN-OUTRO',
      },
    ]);
    await post(t.app, `/api/maquinas/${maquina.id}/agente/serial-confirmar`, {}, tecnico);
    expect((await get(t.app, '/api/maquinas/serial-divergente', tecnico)).json()).toEqual([]);
  });

  it('does not list a deactivated machine', async () => {
    const agente = await agenteRegistrado();
    await agente.inventario(comSerial('SN-OUTRO'));
    await owner.db.update(maquinas).set({ ativo: false }).where(eq(maquinas.id, maquina.id));
    expect((await get(t.app, '/api/maquinas/serial-divergente', tecnico)).json()).toEqual([]);
  });
});
