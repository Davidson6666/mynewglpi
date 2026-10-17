// Database rules of stage 3 (they hold even when the API is bypassed).
import { STATUS_CHAMADO, transicaoValida, type StatusChamado } from '@glpi/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  chamadoComentarios,
  chamadoEventos,
  chamados,
  pausas,
  sessoesRemotas,
} from '../src/db/schema.js';
import {
  comoApp,
  criarChamado,
  criarCliente,
  criarMaquina,
  criarUsuario,
  encerrarConexoes,
  erroDoBanco,
  limparBanco,
  owner,
} from './helpers/db.js';

afterAll(encerrarConexoes);
beforeEach(limparBanco);

describe('status transitions (criterion 3)', () => {
  it('the database function matches TRANSICOES for every pair', async () => {
    const r = await owner.db.execute<{ de: StatusChamado; para: StatusChamado; ok: boolean }>(sql`
      select de, para, chamado_transicao_valida(de, para) as ok
      from unnest(enum_range(null::status_chamado)) de, unnest(enum_range(null::status_chamado)) para
    `);
    expect(r.rows).toHaveLength(STATUS_CHAMADO.length ** 2);
    for (const { de, para, ok } of r.rows)
      expect(ok, `${de} -> ${para}`).toBe(transicaoValida(de, para));
  });

  it('rejects fechado -> em_atendimento even for the application role', async () => {
    const c = await criarCliente();
    const t = await criarUsuario({ perfis: ['tecnico'], carteira: [c.id] });
    const ch = await criarChamado(c);
    await owner.db.update(chamados).set({ status: 'resolvido' }).where(eq(chamados.id, ch.id));
    await owner.db
      .update(chamados)
      .set({ status: 'fechado', fechadoEm: new Date() })
      .where(eq(chamados.id, ch.id));
    const erro = await erroDoBanco(
      comoApp(t.id, (tx) =>
        tx.update(chamados).set({ status: 'em_atendimento' }).where(eq(chamados.id, ch.id)),
      ),
    );
    expect(erro).toMatch(/transicao_invalida/);
  });

  it('reopening a closed ticket is limited to 7 days', async () => {
    const c = await criarCliente();
    const t = await criarUsuario({ perfis: ['tecnico'], carteira: [c.id] });
    const ch = await criarChamado(c);
    await owner.db.update(chamados).set({ status: 'resolvido' }).where(eq(chamados.id, ch.id));
    const oitoDias = new Date(Date.now() - 8 * 86_400_000);
    await owner.db
      .update(chamados)
      .set({ status: 'fechado', fechadoEm: oitoDias })
      .where(eq(chamados.id, ch.id));
    expect(
      await erroDoBanco(
        comoApp(t.id, (tx) =>
          tx.update(chamados).set({ status: 'aberto' }).where(eq(chamados.id, ch.id)),
        ),
      ),
    ).toMatch(/reabertura_expirada/);
  });

  // docs/etapa-4.md (approved 2026-10-17).
  it('reopening keeps the technician: resolvido -> em_atendimento, fechado -> aberto', async () => {
    const c = await criarCliente();
    const t = await criarUsuario({ perfis: ['tecnico'], carteira: [c.id] });
    const comTecnico = await criarChamado(c, { responsavelId: t.id });
    const semTecnico = await criarChamado(c);
    for (const ch of [comTecnico, semTecnico]) {
      await owner.db.update(chamados).set({ status: 'resolvido' }).where(eq(chamados.id, ch.id));
    }
    const mudar = (id: string, status: StatusChamado) =>
      comoApp(t.id, (tx) => tx.update(chamados).set({ status }).where(eq(chamados.id, id)));

    expect(await erroDoBanco(mudar(comTecnico.id, 'aberto'))).toMatch(/reabertura_com_tecnico/);
    expect(await erroDoBanco(mudar(semTecnico.id, 'em_atendimento'))).toMatch(
      /reabertura_sem_tecnico/,
    );
    await mudar(comTecnico.id, 'em_atendimento');
    await mudar(semTecnico.id, 'aberto');

    // Closed within 7 days: only back to aberto, never straight to em_atendimento.
    const fechado = await criarChamado(c, { responsavelId: t.id });
    await owner.db.update(chamados).set({ status: 'resolvido' }).where(eq(chamados.id, fechado.id));
    await owner.db
      .update(chamados)
      .set({ status: 'fechado', fechadoEm: new Date(Date.now() - 6 * 86_400_000) })
      .where(eq(chamados.id, fechado.id));
    expect(await erroDoBanco(mudar(fechado.id, 'em_atendimento'))).toMatch(/transicao_invalida/);
    await mudar(fechado.id, 'aberto');
    const [depois] = await owner.db.select().from(chamados).where(eq(chamados.id, fechado.id));
    expect(depois).toMatchObject({ status: 'aberto', responsavelId: t.id });
  });

  it('every status change creates an event with author, previous and new value (criterion 4)', async () => {
    const c = await criarCliente();
    const t = await criarUsuario({ perfis: ['tecnico'], carteira: [c.id] });
    const ch = await criarChamado(c);
    for (const status of [
      'em_atendimento',
      'aguardando_peca',
      'em_atendimento',
      'resolvido',
    ] as const) {
      await comoApp(t.id, (tx) =>
        tx.update(chamados).set({ status }).where(eq(chamados.id, ch.id)),
      );
    }
    const ev = await owner.db
      .select()
      .from(chamadoEventos)
      .where(eq(chamadoEventos.chamadoId, ch.id))
      .orderBy(chamadoEventos.criadoEm);
    expect(ev.map((e) => e.tipo)).toEqual([
      'aberto',
      'status_alterado',
      'status_alterado',
      'status_alterado',
      'status_alterado',
    ]);
    const mudancas = ev.filter((e) => e.tipo === 'status_alterado');
    expect(mudancas.map((e) => e.dados)).toEqual([
      { de: 'aberto', para: 'em_atendimento' },
      { de: 'em_atendimento', para: 'aguardando_peca' },
      { de: 'aguardando_peca', para: 'em_atendimento' },
      { de: 'em_atendimento', para: 'resolvido' },
    ]);
    expect(mudancas.every((e) => e.autorId === t.id && e.criadoEm instanceof Date)).toBe(true);
  });

  it('pausing opens a pause record; leaving it closes the record; nothing is deleted', async () => {
    const c = await criarCliente();
    const t = await criarUsuario({ perfis: ['tecnico'], carteira: [c.id] });
    const ch = await criarChamado(c);
    for (const status of ['aguardando_cliente', 'visita_agendada', 'em_atendimento'] as const) {
      await comoApp(t.id, (tx) =>
        tx.update(chamados).set({ status }).where(eq(chamados.id, ch.id)),
      );
    }
    const ps = await owner.db
      .select()
      .from(pausas)
      .where(eq(pausas.chamadoId, ch.id))
      .orderBy(pausas.inicio);
    expect(ps.map((p) => p.motivo)).toEqual(['aguardando_cliente', 'visita_agendada']);
    expect(ps.every((p) => p.fim !== null)).toBe(true);
    // The application cannot write pauses directly.
    expect(await erroDoBanco(comoApp(t.id, (tx) => tx.delete(pausas)))).toMatch(
      /permission denied/,
    );
  });
});

describe('ticket number (criterion 21)', () => {
  it('is sequential per customer and has no gaps when a transaction fails', async () => {
    const a = await criarCliente();
    const b = await criarCliente();
    const t = await criarUsuario({ perfis: ['tecnico_amplo'] });
    const novo = (c: typeof a) => ({
      clienteId: c.id,
      titulo: 'x',
      descricao: 'x',
      urgenciaDeclarada: 'media' as const,
      prazoPrimeiroAtendimento: new Date(),
    });
    const n1 = (await comoApp(t.id, (tx) => tx.insert(chamados).values(novo(a)).returning()))[0]
      ?.numero;
    // A failing transaction (unit of another customer) must not consume a number.
    await expect(
      comoApp(t.id, async (tx) => {
        await tx.insert(chamados).values({ ...novo(a), unidadeId: b.unidadeId });
      }),
    ).rejects.toThrow();
    await expect(
      comoApp(t.id, async (tx) => {
        await tx.insert(chamados).values(novo(a));
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    const n2 = (await comoApp(t.id, (tx) => tx.insert(chamados).values(novo(a)).returning()))[0]
      ?.numero;
    const nb = (await comoApp(t.id, (tx) => tx.insert(chamados).values(novo(b)).returning()))[0]
      ?.numero;
    expect([n1, n2, nb]).toEqual([1, 2, 1]);
  });

  it('concurrent inserts still get consecutive numbers', async () => {
    const a = await criarCliente();
    const t = await criarUsuario({ perfis: ['tecnico_amplo'] });
    const numeros = await Promise.all(
      Array.from({ length: 8 }, () =>
        comoApp(t.id, (tx) =>
          tx
            .insert(chamados)
            .values({
              clienteId: a.id,
              titulo: 'x',
              descricao: 'x',
              urgenciaDeclarada: 'baixa',
              prazoPrimeiroAtendimento: new Date(),
            })
            .returning(),
        ),
      ),
    );
    expect(numeros.map((r) => r[0]?.numero).sort((x, y) => (x ?? 0) - (y ?? 0))).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);
  });
});

describe('composite keys (criterion 2)', () => {
  it('rejects a machine or unit of another customer', async () => {
    const a = await criarCliente();
    const b = await criarCliente();
    const mb = await criarMaquina(b);
    expect(await erroDoBanco(criarChamado(a, { maquinaId: mb.id }))).toMatch(/chamados_maquina_fk/);
    expect(await erroDoBanco(criarChamado(a, { unidadeId: b.unidadeId }))).toMatch(
      /chamados_unidade_fk/,
    );
  });

  it('rejects a requester of another customer', async () => {
    const a = await criarCliente();
    const b = await criarCliente();
    const solicitante = await criarUsuario({ perfis: ['cliente'], clientes: [b.id] });
    expect(await erroDoBanco(criarChamado(a, { solicitanteId: solicitante.id }))).toMatch(
      /chamados_solicitante_fk/,
    );
  });
});

describe('remote sessions (criteria 12, 13, 14)', () => {
  async function cenario() {
    const c = await criarCliente();
    const m = await criarMaquina(c, { anydeskId: '123456789' });
    const t = await criarUsuario({ perfis: ['tecnico'], carteira: [c.id] });
    const ch = await criarChamado(c, { maquinaId: m.id });
    const iniciar = (extra: Partial<typeof sessoesRemotas.$inferInsert> = {}) =>
      comoApp(t.id, (tx) =>
        tx
          .insert(sessoesRemotas)
          .values({
            chamadoId: ch.id,
            maquinaId: m.id,
            tecnicoId: t.id,
            clienteId: c.id,
            modo: 'com_confirmacao',
            ...extra,
          })
          .returning(),
      );
    return { c, m, t, ch, iniciar };
  }

  it('can only start inside an open ticket', async () => {
    const { ch, iniciar } = await cenario();
    await owner.db.update(chamados).set({ status: 'resolvido' }).where(eq(chamados.id, ch.id));
    expect(await erroDoBanco(iniciar())).toMatch(/sessao_exige_chamado_aberto/);
  });

  it('closes once; nothing else can be changed or deleted', async () => {
    const { t, iniciar } = await cenario();
    const [s] = await iniciar();
    const atualizar = (valores: Partial<typeof sessoesRemotas.$inferInsert>) =>
      comoApp(t.id, (tx) =>
        tx.update(sessoesRemotas).set(valores).where(eq(sessoesRemotas.id, s!.id)),
      );

    expect(await erroDoBanco(atualizar({ modo: 'nao_atendido' }))).toMatch(/sessao_imutavel/);
    expect(await erroDoBanco(atualizar({ iniciadaEm: new Date(0) }))).toMatch(/sessao_imutavel/);
    await atualizar({ resultado: 'concluida', encerradaEm: new Date() });
    expect(
      await erroDoBanco(atualizar({ resultado: 'cancelada', encerradaEm: new Date() })),
    ).toMatch(/sessao_imutavel/);
    expect(await erroDoBanco(comoApp(t.id, (tx) => tx.delete(sessoesRemotas)))).toMatch(
      /permission denied/,
    );
  });

  it('confirmada_pelo_agente is always false in this stage', async () => {
    const { iniciar } = await cenario();
    expect(await erroDoBanco(iniciar({ confirmadaPeloAgente: true }))).toMatch(
      /sessoes_remotas_sem_agente/,
    );
  });

  it('must target the machine of the ticket', async () => {
    const { c, iniciar } = await cenario();
    const outra = await criarMaquina(c);
    expect(await erroDoBanco(iniciar({ maquinaId: outra.id }))).toMatch(
      /sessao_maquina_diferente_do_chamado/,
    );
  });
});

describe('history tables are insert-only', () => {
  it('chamado_eventos and chamado_comentarios reject UPDATE and DELETE', async () => {
    const c = await criarCliente();
    const t = await criarUsuario({ perfis: ['tecnico'], carteira: [c.id] });
    const ch = await criarChamado(c);
    await comoApp(t.id, (tx) =>
      tx
        .insert(chamadoComentarios)
        .values({ chamadoId: ch.id, clienteId: c.id, autorId: t.id, texto: 'oi' }),
    );
    for (const tabela of ['chamado_eventos', 'chamado_comentarios', 'notificacao_envios']) {
      for (const comando of [`update ${tabela} set id = id`, `delete from ${tabela}`]) {
        expect(
          await erroDoBanco(comoApp(t.id, (tx) => tx.execute(sql.raw(comando)))),
          comando,
        ).toMatch(/permission denied/);
      }
    }
  });
});
