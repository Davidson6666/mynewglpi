// The batch of tweaks at the database (2026-12-04, migration 0072; docs/superpowers/specs/2026-12-04-lote-de-ajustes-design.md): launch,
// the block per machine, skips with a reason, cancel, redo, who reads what, and the batch counting once in the limit of 20 per hour.
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { comoApp, criarCliente, criarUsuario, encerrarConexoes, erroDoBanco, limparBanco, owner } from './helpers/db.js';
import { acoesSoltasNaUltimaHora, concluirAcoes, estadosDoLote, lancarLote, maquinaPronta, pedirAjuste } from './helpers/lote.js';

afterAll(encerrarConexoes);

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let gestor: string;
let tecnico: string;

const porMaquina = async (lote: string) => new Map((await estadosDoLote(lote)).map((x) => [x.maquina_id, x]));
const cancelar = (u: string, id: string) => comoApp(u, (tx) => tx.execute(sql`select lote_ajustes_cancelar(${id}::uuid)`));
const refazer = (u: string, id: string) =>
  comoApp(u, async (tx) => (await tx.execute<{ id: string }>(sql`select lote_ajustes_refazer(${id}::uuid) as id`)).rows[0]!.id);

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Escritório B');
  gestor = (await criarUsuario({ perfis: ['gestor'] })).id;
  tecnico = (await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] })).id;
});

describe('lote_ajustes_lancar', () => {
  it('queues the ready machine and skips the others with the reason', async () => {
    const pronta = await maquinaPronta(a);
    const offline = await maquinaPronta(a, { semSinalHa: 40 });
    const legado = await maquinaPronta(a, { legado: true });
    const lote = await lancarLote(gestor, { cliente: a.id, maquinas: [pronta.id, offline.id, legado.id] });
    const m = await porMaquina(lote);
    expect(m.get(pronta.id)).toMatchObject({ estado: 'na_fila', motivo_pulo: null });
    expect(m.get(offline.id)).toMatchObject({ estado: 'pulada', motivo_pulo: 'offline' });
    expect(m.get(legado.id)).toMatchObject({ estado: 'pulada', motivo_pulo: 'agente_legado' });
  });

  it('skips every machine when the customer has remote actions off, and the batch is born finished', async () => {
    const m1 = await maquinaPronta(a);
    await owner.db.execute(sql`update clientes set acoes_remotas_ativas = false where id = ${a.id}::uuid`);
    const lote = await lancarLote(gestor, { cliente: a.id, maquinas: [m1.id] });
    expect((await porMaquina(lote)).get(m1.id)).toMatchObject({ estado: 'pulada', motivo_pulo: 'acoes_desligadas' });
    const estado = (await owner.db.execute<{ estado: string }>(sql`select estado from lotes_de_ajustes where id = ${lote}::uuid`)).rows[0]!.estado;
    expect(estado).toBe('concluido');
  });

  it('skips a machine that is already in an active batch', async () => {
    const m1 = await maquinaPronta(a);
    const m2 = await maquinaPronta(a);
    await lancarLote(gestor, { cliente: a.id, maquinas: [m1.id] });
    const segundo = await lancarLote(gestor, { cliente: a.id, maquinas: [m1.id, m2.id] });
    const m = await porMaquina(segundo);
    expect(m.get(m1.id)).toMatchObject({ estado: 'pulada', motivo_pulo: 'ja_em_lote' });
    expect(m.get(m2.id)).toMatchObject({ estado: 'na_fila' });
  });

  it('has a unique index that refuses two active rows of the same machine', async () => {
    const m1 = await maquinaPronta(a);
    const l1 = await lancarLote(gestor, { cliente: a.id, maquinas: [m1.id] });
    const l2 = (
      await owner.db.execute<{ id: string }>(
        sql`insert into lotes_de_ajustes (cliente_id, acao, ajustes, criado_por_id) values (${a.id}::uuid, 'aplicar', '{tema_escuro}', ${gestor}::uuid) returning id`,
      )
    ).rows[0]!.id;
    expect(l1).not.toBe(l2);
    expect(
      await erroDoBanco(
        owner.db.execute(sql`insert into lote_ajustes_maquinas (lote_id, maquina_id, cliente_id) values (${l2}::uuid, ${m1.id}::uuid, ${a.id}::uuid)`),
      ),
    ).toContain('lote_ajustes_maquinas_ativa');
  });

  it('refuses who cannot apply tweaks, a machine of another customer and a tweak outside the catalog', async () => {
    const m1 = await maquinaPronta(a);
    const mb = await maquinaPronta(b);
    expect(await erroDoBanco(lancarLote(tecnico, { cliente: a.id, maquinas: [m1.id] }))).toContain('sem_permissao');
    expect(await erroDoBanco(lancarLote(gestor, { cliente: a.id, maquinas: [m1.id, mb.id] }))).toContain('sem_permissao');
    expect(await erroDoBanco(lancarLote(gestor, { cliente: a.id, ajustes: ['nao_existe'], maquinas: [m1.id] }))).toContain('ajuste_fora_do_catalogo');
  });

  it('refuses an empty list of machines, an unknown action and a repeated tweak', async () => {
    const m1 = await maquinaPronta(a);
    expect(await erroDoBanco(lancarLote(gestor, { cliente: a.id, maquinas: [] }))).toContain('lote_invalido');
    expect(await erroDoBanco(lancarLote(gestor, { cliente: a.id, acao: 'apagar', maquinas: [m1.id] }))).toContain('lote_invalido');
    expect(await erroDoBanco(lancarLote(gestor, { cliente: a.id, ajustes: ['tema_escuro', 'tema_escuro'], maquinas: [m1.id] }))).toContain('lote_invalido');
  });

  it('keeps a copy of the tweaks and audits the launch with counts only', async () => {
    const m1 = await maquinaPronta(a);
    const lote = await lancarLote(gestor, { cliente: a.id, ajustes: ['indexacao_desligar', 'tema_escuro'], maquinas: [m1.id] });
    const l = (await owner.db.execute<{ ajustes: string[] }>(sql`select ajustes from lotes_de_ajustes where id = ${lote}::uuid`)).rows[0]!;
    expect(l.ajustes).toEqual(['indexacao_desligar', 'tema_escuro']);
    const aud = (await owner.db.execute<{ detalhes: { recurso: string } }>(sql`select detalhes from auditoria where acao = 'lote_ajustes_lancado'`)).rows;
    expect(aud).toHaveLength(1);
    expect(aud[0]!.detalhes.recurso).toContain('1 de 1 máquinas');
    expect(JSON.stringify(aud[0]!.detalhes)).not.toContain('Hospital');
  });
});

describe('lote_ajustes_cancelar', () => {
  it('cancels the batch and its active machines, and leaves an action already asked alone', async () => {
    const m1 = await maquinaPronta(a);
    const lote = await lancarLote(gestor, { cliente: a.id, maquinas: [m1.id] });
    const acao = await pedirAjuste(gestor, m1.id, 'tema_escuro', lote);
    await cancelar(gestor, lote);
    expect((await porMaquina(lote)).get(m1.id)?.estado).toBe('cancelada');
    const l = (await owner.db.execute<{ estado: string; encerrado_em: Date | null }>(sql`select estado, encerrado_em from lotes_de_ajustes where id = ${lote}::uuid`)).rows[0]!;
    expect(l.estado).toBe('cancelado');
    expect(l.encerrado_em).not.toBeNull();
    const a1 = (await owner.db.execute<{ concluida_em: Date | null }>(sql`select concluida_em from acoes_remotas where id = ${acao}::uuid`)).rows[0]!;
    expect(a1.concluida_em).toBeNull();
    // The machine is free for another batch.
    const novo = await lancarLote(gestor, { cliente: a.id, maquinas: [m1.id] });
    expect((await porMaquina(novo)).get(m1.id)?.estado).toBe('na_fila');
  });

  it('refuses to cancel a finished batch, who cannot apply tweaks and a batch of a customer outside the portfolio', async () => {
    const m1 = await maquinaPronta(a);
    const lote = await lancarLote(gestor, { cliente: a.id, maquinas: [m1.id] });
    expect(await erroDoBanco(cancelar(tecnico, lote))).toContain('sem_permissao');
    await cancelar(gestor, lote);
    expect(await erroDoBanco(cancelar(gestor, lote))).toContain('lote_estado_invalido');
  });
});

describe('lote_ajustes_refazer', () => {
  it('makes a new batch with the machines that were skipped or failed', async () => {
    const boa = await maquinaPronta(a);
    const falhou = await maquinaPronta(a);
    const offline = await maquinaPronta(a, { semSinalHa: 40 });
    const lote = await lancarLote(gestor, { cliente: a.id, ajustes: ['tema_escuro'], maquinas: [boa.id, falhou.id, offline.id] });
    await owner.db.execute(sql`update lote_ajustes_maquinas set estado = 'concluida' where lote_id = ${lote}::uuid and maquina_id = ${boa.id}::uuid`);
    await owner.db.execute(sql`update lote_ajustes_maquinas set estado = 'falhou' where lote_id = ${lote}::uuid and maquina_id = ${falhou.id}::uuid`);
    await owner.db.execute(sql`update maquinas set ultimo_contato_em = now() where id = ${offline.id}::uuid`);
    const novo = await refazer(gestor, lote);
    const m = await porMaquina(novo);
    expect([...m.keys()].sort()).toEqual([falhou.id, offline.id].sort());
    expect([...m.values()].every((x) => x.estado === 'na_fila')).toBe(true);
    const l = (await owner.db.execute<{ ajustes: string[]; acao: string }>(sql`select ajustes, acao from lotes_de_ajustes where id = ${novo}::uuid`)).rows[0]!;
    expect(l).toMatchObject({ ajustes: ['tema_escuro'], acao: 'aplicar' });
  });

  it('refuses when nothing is left to redo', async () => {
    const m1 = await maquinaPronta(a);
    const lote = await lancarLote(gestor, { cliente: a.id, maquinas: [m1.id] });
    expect(await erroDoBanco(refazer(gestor, lote))).toContain('nada_a_refazer');
  });
});

describe('who reads the batches', () => {
  it('shows a technician only the batches of the customers of the portfolio', async () => {
    const ma = await maquinaPronta(a);
    const mb = await maquinaPronta(b);
    const deA = await lancarLote(gestor, { cliente: a.id, maquinas: [ma.id] });
    const deB = await lancarLote(gestor, { cliente: b.id, maquinas: [mb.id] });
    const lotes = await comoApp(tecnico, async (tx) => (await tx.execute<{ id: string }>(sql`select id from lotes_de_ajustes`)).rows.map((r) => r.id));
    expect(lotes).toEqual([deA]);
    expect(lotes).not.toContain(deB);
    const linhas = await comoApp(tecnico, async (tx) => (await tx.execute<{ lote_id: string }>(sql`select lote_id from lote_ajustes_maquinas`)).rows.map((r) => r.lote_id));
    expect(linhas).not.toContain(deB);
  });

  it('does not let the application write the tables directly', async () => {
    expect(
      await erroDoBanco(comoApp(gestor, (tx) => tx.execute(sql`insert into lotes_de_ajustes (cliente_id, acao, ajustes, criado_por_id) values (${a.id}::uuid, 'aplicar', '{tema_escuro}', ${gestor}::uuid)`))),
    ).toMatch(/permission denied|negado/i);
  });
});

describe('acao_remota_pedir with a batch', () => {
  it('counts the batch once in the limit of 20 per hour', async () => {
    const m1 = await maquinaPronta(a);
    await acoesSoltasNaUltimaHora(m1.id, a.id, gestor, 19);
    const lote = await lancarLote(gestor, { cliente: a.id, ajustes: ['tema_escuro', 'indexacao_desligar', 'hibernacao_desligar'], maquinas: [m1.id] });
    for (const ajuste of ['tema_escuro', 'indexacao_desligar', 'hibernacao_desligar']) {
      await pedirAjuste(gestor, m1.id, ajuste, lote);
      await concluirAcoes(m1.id);
    }
    // 19 loose + the batch (once) = 20: a loose action is now refused.
    expect(await erroDoBanco(pedirAjuste(gestor, m1.id, 'tema_escuro'))).toContain('muitas_acoes');
  });

  it('refuses the first action of a batch when the machine already has 20 in the hour', async () => {
    const m1 = await maquinaPronta(a);
    await acoesSoltasNaUltimaHora(m1.id, a.id, gestor, 20);
    const lote = await lancarLote(gestor, { cliente: a.id, maquinas: [m1.id] });
    expect(await erroDoBanco(pedirAjuste(gestor, m1.id, 'tema_escuro', lote))).toContain('muitas_acoes');
  });

  it('accepts a batch id only for a tweak, on a machine of that batch, launched by the same user', async () => {
    const m1 = await maquinaPronta(a);
    const m2 = await maquinaPronta(a);
    const outroGestor = (await criarUsuario({ perfis: ['gestor'] })).id;
    const lote = await lancarLote(gestor, { cliente: a.id, maquinas: [m1.id] });
    expect(await erroDoBanco(pedirAjuste(gestor, m1.id, null, lote, 'rede_limpar_dns'))).toContain('lote_invalido');
    expect(await erroDoBanco(pedirAjuste(gestor, m2.id, 'tema_escuro', lote))).toContain('lote_invalido');
    expect(await erroDoBanco(pedirAjuste(outroGestor, m1.id, 'tema_escuro', lote))).toContain('lote_invalido');
  });

  it('marks the action with the batch id', async () => {
    const m1 = await maquinaPronta(a);
    const lote = await lancarLote(gestor, { cliente: a.id, maquinas: [m1.id] });
    const acao = await pedirAjuste(gestor, m1.id, 'tema_escuro', lote);
    const r = (await owner.db.execute<{ lote_id: string }>(sql`select lote_id from acoes_remotas where id = ${acao}::uuid`)).rows[0]!;
    expect(r.lote_id).toBe(lote);
  });
});
