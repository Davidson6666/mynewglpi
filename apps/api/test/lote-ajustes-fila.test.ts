// The queue of the tweak batches (2026-12-04, migration 0072; docs/superpowers/plans/2026-12-04-lote-de-ajustes.md, Task 4): once a minute the
// database function asks ONE action per machine, in the order of the batch, waits for the answer and stops a machine at its first failure.
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { avancarLotes } from '../src/agente/lote-ajustes.js';
import { TelegramFalso } from '../src/chamados/telegram.js';
import { executarTarefas } from '../src/chamados/tarefas.js';
import type { Db } from '../src/db/cliente.js';
import { app, criarCliente, criarUsuario, encerrarConexoes, erroDoBanco, limparBanco, owner, sistema } from './helpers/db.js';
import { estadosDoLote, lancarLote, maquinaPronta } from './helpers/lote.js';

afterAll(encerrarConexoes);

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let gestor: string;

const avancar = async () => (await sistema.db.execute<{ n: number }>(sql`select lote_ajustes_avancar() as n`)).rows[0]!.n;
const acoesDoLote = async (lote: string, maquina: string) =>
  (
    await owner.db.execute<{ id: string; alvo: string; concluida_em: Date | null }>(
      sql`select id, alvo, concluida_em from acoes_remotas where lote_id = ${lote}::uuid and maquina_id = ${maquina}::uuid order by pedida_em, id`,
    )
  ).rows;
const linha = async (lote: string, maquina: string) =>
  (
    await owner.db.execute<{ estado: string; motivo_pulo: string | null; motivo_falha: string | null; ajuste_atual: string | null; posicao_atual: number }>(
      sql`select estado, motivo_pulo, motivo_falha, ajuste_atual, posicao_atual from lote_ajustes_maquinas where lote_id = ${lote}::uuid and maquina_id = ${maquina}::uuid`,
    )
  ).rows[0]!;
const estadoDoLote = async (lote: string) =>
  (await owner.db.execute<{ estado: string; encerrado_em: Date | null }>(sql`select estado, encerrado_em from lotes_de_ajustes where id = ${lote}::uuid`)).rows[0]!;
/** The agent answered the pending action(s) of the machine. */
const responder = (maquina: string, resultado = 'concluida', codigo: string | null = null) =>
  owner.db.execute(
    sql`update acoes_remotas set concluida_em = now(), resultado = ${resultado}, codigo_resultado = ${codigo}, entregue_em = coalesce(entregue_em, now())
        where maquina_id = ${maquina}::uuid and concluida_em is null`,
  );

const AJUSTES = ['tema_escuro', 'indexacao_desligar', 'hibernacao_desligar'];

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  gestor = (await criarUsuario({ perfis: ['gestor'] })).id;
});

describe('lote_ajustes_avancar', () => {
  it('asks only the first tweak of each machine and waits for the answer before the next', async () => {
    const m1 = await maquinaPronta(a);
    const m2 = await maquinaPronta(a);
    const lote = await lancarLote(gestor, { cliente: a.id, ajustes: AJUSTES, maquinas: [m1.id, m2.id] });
    expect(await avancar()).toBe(2);
    for (const m of [m1, m2]) {
      expect((await acoesDoLote(lote, m.id)).map((x) => x.alvo)).toEqual(['tema_escuro']);
      expect(await linha(lote, m.id)).toMatchObject({ estado: 'em_andamento', ajuste_atual: 'tema_escuro', posicao_atual: 1 });
    }
    expect((await estadoDoLote(lote)).estado).toBe('em_andamento');
    // The agent did not answer: nothing new is asked.
    expect(await avancar()).toBe(0);
    expect(await acoesDoLote(lote, m1.id)).toHaveLength(1);
  });

  it('asks the next tweak in the order of the batch after each answer, and finishes the machine and the batch', async () => {
    const m1 = await maquinaPronta(a);
    const lote = await lancarLote(gestor, { cliente: a.id, ajustes: AJUSTES, maquinas: [m1.id] });
    await avancar();
    await responder(m1.id);
    expect(await avancar()).toBe(1);
    await responder(m1.id);
    await avancar();
    await responder(m1.id);
    expect((await acoesDoLote(lote, m1.id)).map((x) => x.alvo)).toEqual(AJUSTES);
    expect(await avancar()).toBe(1);
    expect(await linha(lote, m1.id)).toMatchObject({ estado: 'concluida', posicao_atual: 3 });
    const l = await estadoDoLote(lote);
    expect(l.estado).toBe('concluido');
    expect(l.encerrado_em).not.toBeNull();
    // The machine is free again for another batch.
    const novo = await lancarLote(gestor, { cliente: a.id, maquinas: [m1.id] });
    expect((await linha(novo, m1.id)).estado).toBe('na_fila');
  });

  it('stops only the machine whose tweak failed', async () => {
    const m1 = await maquinaPronta(a);
    const m2 = await maquinaPronta(a);
    const lote = await lancarLote(gestor, { cliente: a.id, ajustes: AJUSTES, maquinas: [m1.id, m2.id] });
    await avancar();
    await responder(m1.id, 'falhou', 'sem_acesso');
    await responder(m2.id);
    await avancar();
    expect(await linha(lote, m1.id)).toMatchObject({ estado: 'falhou', motivo_falha: 'sem_acesso' });
    expect(await acoesDoLote(lote, m1.id)).toHaveLength(1);
    expect(await linha(lote, m2.id)).toMatchObject({ estado: 'em_andamento', ajuste_atual: 'indexacao_desligar' });
    // A refusal of the agent ends the machine too, with the result as the code when it gave none.
    await responder(m2.id, 'recusada');
    await avancar();
    expect(await linha(lote, m2.id)).toMatchObject({ estado: 'falhou', motivo_falha: 'recusada' });
    expect((await estadoDoLote(lote)).estado).toBe('concluido');
  });

  it('skips a machine that went offline before its first tweak, but fails one that went offline later', async () => {
    const m1 = await maquinaPronta(a);
    const m2 = await maquinaPronta(a);
    const lote = await lancarLote(gestor, { cliente: a.id, ajustes: AJUSTES, maquinas: [m1.id, m2.id] });
    await owner.db.execute(sql`update maquinas set ultimo_contato_em = now() - interval '40 minutes' where id = ${m1.id}::uuid`);
    await avancar();
    expect(await linha(lote, m1.id)).toMatchObject({ estado: 'pulada', motivo_pulo: 'offline' });
    await responder(m2.id);
    await owner.db.execute(sql`update maquinas set ultimo_contato_em = now() - interval '40 minutes' where id = ${m2.id}::uuid`);
    await avancar();
    expect(await linha(lote, m2.id)).toMatchObject({ estado: 'falhou', motivo_falha: 'maquina_offline' });
  });

  it('fails the next tweak when who launched the batch lost the permission', async () => {
    const m1 = await maquinaPronta(a);
    const lote = await lancarLote(gestor, { cliente: a.id, ajustes: AJUSTES, maquinas: [m1.id] });
    await avancar();
    await responder(m1.id);
    await owner.db.execute(sql`delete from usuario_perfis where usuario_id = ${gestor}::uuid`);
    await avancar();
    expect(await linha(lote, m1.id)).toMatchObject({ estado: 'falhou', motivo_falha: 'sem_permissao' });
    expect(await acoesDoLote(lote, m1.id)).toHaveLength(1);
  });

  it('fails a machine whose action was never answered, so the batch is not endless', async () => {
    const m1 = await maquinaPronta(a);
    const m2 = await maquinaPronta(a);
    const lote = await lancarLote(gestor, { cliente: a.id, ajustes: AJUSTES, maquinas: [m1.id, m2.id] });
    await avancar();
    // m1: delivered to the agent 40 minutes ago and never answered. m2: never delivered and past its deadline.
    await owner.db.execute(sql`update acoes_remotas set entregue_em = now() - interval '40 minutes' where maquina_id = ${m1.id}::uuid`);
    await owner.db.execute(sql`update acoes_remotas set expira_em = now() - interval '1 minute' where maquina_id = ${m2.id}::uuid`);
    await avancar();
    expect(await linha(lote, m1.id)).toMatchObject({ estado: 'falhou', motivo_falha: 'sem_resposta' });
    expect(await linha(lote, m2.id)).toMatchObject({ estado: 'falhou', motivo_falha: 'sem_resposta' });
    expect((await estadoDoLote(lote)).estado).toBe('concluido');
  });

  it('waits, without changing the machine, while another action of the machine is in progress', async () => {
    const m1 = await maquinaPronta(a);
    const lote = await lancarLote(gestor, { cliente: a.id, ajustes: AJUSTES, maquinas: [m1.id] });
    await owner.db.execute(
      sql`insert into acoes_remotas (cliente_id, maquina_id, acao, pedida_por_id, expira_em) values (${a.id}::uuid, ${m1.id}::uuid, 'rede_limpar_dns', ${gestor}::uuid, now() + interval '10 minutes')`,
    );
    expect(await avancar()).toBe(0);
    expect((await linha(lote, m1.id)).estado).toBe('na_fila');
    await responder(m1.id);
    expect(await avancar()).toBe(1);
    expect((await linha(lote, m1.id)).estado).toBe('em_andamento');
  });

  it('does not advance a cancelled batch', async () => {
    const m1 = await maquinaPronta(a);
    const lote = await lancarLote(gestor, { cliente: a.id, ajustes: AJUSTES, maquinas: [m1.id] });
    await owner.db.execute(sql`update lote_ajustes_maquinas set estado = 'cancelada' where lote_id = ${lote}::uuid`);
    await owner.db.execute(sql`update lotes_de_ajustes set estado = 'cancelado' where id = ${lote}::uuid`);
    expect(await avancar()).toBe(0);
    expect(await acoesDoLote(lote, m1.id)).toHaveLength(0);
  });

  it('is closed to the application role', async () => {
    expect(await erroDoBanco(app.db.execute(sql`select lote_ajustes_avancar()`))).toMatch(/permission denied|negado/i);
  });
});

describe('avancarLotes and the scheduled jobs', () => {
  it('runs inside executarTarefas', async () => {
    const m1 = await maquinaPronta(a);
    const lote = await lancarLote(gestor, { cliente: a.id, ajustes: AJUSTES, maquinas: [m1.id] });
    await executarTarefas({ db: sistema.db, telegram: new TelegramFalso(), appUrl: 'https://x.test', maxTentativas: 5, frotaVigiaAtivo: false });
    expect((await estadosDoLote(lote))[0]!.estado).toBe('em_andamento');
  });

  it('never throws when the database fails, so another job still runs', async () => {
    const quebrado = { execute: () => Promise.reject(new Error('boom')) } as unknown as Db;
    await expect(avancarLotes({ db: quebrado })).resolves.toBe(0);
  });
});
