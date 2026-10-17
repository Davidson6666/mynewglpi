// MANDATORY isolation tests for the stage 3 tables (RLS through glpi_app).
import { EVENTOS_VISIVEIS_CLIENTE } from '@glpi/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  chamadoComentarios,
  chamadoEventos,
  chamados,
  pausas,
  sessoesRemotas,
  visitas,
} from '../src/db/schema.js';
import {
  comoApp,
  criarChamado,
  criarCliente,
  criarMaquina,
  criarUsuario,
  encerrarConexoes,
  limparBanco,
  owner,
} from './helpers/db.js';

afterAll(encerrarConexoes);

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let chA: { id: string };
let chB: { id: string };

async function popular(c: Cliente) {
  const m = await criarMaquina(c, { anydeskId: '123456789' });
  const tec = await criarUsuario({ perfis: ['tecnico'], carteira: [c.id] });
  const ch = await criarChamado(c, { maquinaId: m.id, responsavelId: tec.id });
  await owner.db
    .update(chamados)
    .set({ status: 'aguardando_cliente' })
    .where(eq(chamados.id, ch.id));
  await owner.db.insert(chamadoComentarios).values([
    { chamadoId: ch.id, clienteId: c.id, autorId: tec.id, texto: 'interno', interno: true },
    { chamadoId: ch.id, clienteId: c.id, autorId: tec.id, texto: 'público', interno: false },
  ]);
  await owner.db.insert(visitas).values({ chamadoId: ch.id, clienteId: c.id, tecnicoId: tec.id });
  await owner.db.insert(sessoesRemotas).values({
    chamadoId: ch.id,
    maquinaId: m.id,
    tecnicoId: tec.id,
    clienteId: c.id,
    modo: 'com_confirmacao',
  });
  return { ch, tec };
}

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  chA = (await popular(a)).ch;
  chB = (await popular(b)).ch;
});

const TABELAS = {
  chamados,
  chamadoEventos,
  chamadoComentarios,
  pausas,
  visitas,
  sessoesRemotas,
} as const;

async function clientesVistos(usuarioId: string) {
  const r: Record<string, string[]> = {};
  for (const [nome, tabela] of Object.entries(TABELAS)) {
    const linhas = await comoApp(usuarioId, (tx) =>
      tx.select({ c: tabela.clienteId }).from(tabela),
    );
    r[nome] = [...new Set(linhas.map((l) => l.c))].sort();
  }
  return r;
}

describe('technician outside the portfolio (criterion 1, database level)', () => {
  it('sees nothing of the other customer in any ticket table, nor by id', async () => {
    const t = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    for (const [tabela, vistos] of Object.entries(await clientesVistos(t.id))) {
      if (tabela === 'sessoesRemotas') continue; // only tickets the technician handled
      expect(vistos, tabela).toEqual([a.id]);
    }
    expect(
      await comoApp(t.id, (tx) => tx.select().from(chamados).where(eq(chamados.id, chB.id))),
    ).toEqual([]);
  });

  it('sees a ticket outside the portfolio that was assigned to them', async () => {
    const t = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    await owner.db.update(chamados).set({ responsavelId: t.id }).where(eq(chamados.id, chB.id));
    const vistos = (await comoApp(t.id, (tx) => tx.select().from(chamados)))
      .map((c) => c.id)
      .sort();
    expect(vistos).toEqual([chA.id, chB.id].sort());
  });

  it('gestor sees every ticket', async () => {
    const g = await criarUsuario({ perfis: ['gestor'] });
    for (const [tabela, vistos] of Object.entries(await clientesVistos(g.id))) {
      expect(vistos, tabela).toEqual([a.id, b.id].sort());
    }
  });
});

describe('remote sessions visibility (criterion 15, database level)', () => {
  it('a technician sees sessions only of tickets they handled; gestor sees all', async () => {
    const t = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    expect(await comoApp(t.id, (tx) => tx.select().from(sessoesRemotas))).toEqual([]);
    await owner.db.update(chamados).set({ responsavelId: t.id }).where(eq(chamados.id, chA.id));
    const vistas = await comoApp(t.id, (tx) => tx.select().from(sessoesRemotas));
    expect(vistas.map((s) => s.chamadoId)).toEqual([chA.id]);
    const g = await criarUsuario({ perfis: ['gestor'] });
    expect(await comoApp(g.id, (tx) => tx.select().from(sessoesRemotas))).toHaveLength(2);
  });
});

describe('customer user (criterion 18, database level)', () => {
  it('never sees internal comments, internal events, pauses or sessions', async () => {
    const u = await criarUsuario({
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    // Stage 4: a common customer user sees only the tickets they opened.
    await owner.db.update(chamados).set({ solicitanteId: u.id }).where(eq(chamados.id, chA.id));
    const comentarios = await comoApp(u.id, (tx) => tx.select().from(chamadoComentarios));
    expect(comentarios.map((c) => c.texto)).toEqual(['público']);
    const interno = await owner.db
      .select()
      .from(chamadoComentarios)
      .where(eq(chamadoComentarios.interno, true));
    for (const c of interno) {
      expect(
        await comoApp(u.id, (tx) =>
          tx.select().from(chamadoComentarios).where(eq(chamadoComentarios.id, c.id)),
        ),
      ).toEqual([]);
    }
    for (const tabela of [pausas, sessoesRemotas]) {
      expect(await comoApp(u.id, (tx) => tx.select().from(tabela))).toEqual([]);
    }
    // Stage 4: only the customer timeline events, and the visit (for its date) of own tickets.
    const eventos = await comoApp(u.id, (tx) => tx.select().from(chamadoEventos));
    expect(eventos.length).toBeGreaterThan(0);
    for (const e of eventos) expect(EVENTOS_VISIVEIS_CLIENTE).toContain(e.tipo);
    const vs = await comoApp(u.id, (tx) => tx.select().from(visitas));
    expect(vs.map((v) => v.chamadoId)).toEqual([chA.id]);
    expect((await comoApp(u.id, (tx) => tx.select().from(chamados))).map((c) => c.id)).toEqual([
      chA.id,
    ]);
  });
});
