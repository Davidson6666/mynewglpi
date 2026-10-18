// MANDATORY isolation tests for the customer portal (docs/etapa-4.md), at the database level
// (RLS and triggers through glpi_app). Criteria 1, 2, 3, 13, 14, 19, 20 and the stage 4 tables.
import { MB } from '@glpi/shared';
import { and, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditoria,
  chamadoAnexos,
  chamadoComentarios,
  chamadoEventos,
  chamados,
  convites,
  maquinas,
  perfis,
  sessoesLogin,
  solicitacoesLgpd,
  unidades,
  usuarios,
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
  sistema,
} from './helpers/db.js';

afterAll(encerrarConexoes);

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
/** Second unit of customer A, not released to the customer users below. */
let unidadeA2: string;

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  const [u2] = await owner.db
    .insert(unidades)
    .values({ clienteId: a.id, nome: 'Hospital A - Filial' })
    .returning();
  unidadeA2 = u2!.id;
});

const naUnidade1 = (c: Cliente) => [{ clienteId: c.id, unidadeId: c.unidadeId }];

async function usuarioCliente(c: Cliente, gestor = false) {
  return criarUsuario({
    perfis: ['cliente'],
    clientes: [c.id],
    unidades: naUnidade1(c),
    gestorCliente: gestor,
  });
}

async function anexo(ch: { id: string; clienteId: string }, enviadoPorId: string, tamanho = 1000) {
  const [x] = await owner.db
    .insert(chamadoAnexos)
    .values({
      chamadoId: ch.id,
      clienteId: ch.clienteId,
      enviadoPorId,
      nomeOriginal: 'foto.jpg',
      tipoMime: 'image/jpeg',
      tamanho,
      metadadosRemovidosEm: new Date(),
    })
    .returning();
  return x!;
}

const idsVistos = async (usuarioId: string) =>
  (await comoApp(usuarioId, (tx) => tx.select({ id: chamados.id }).from(chamados)))
    .map((c) => c.id)
    .sort();

describe('ticket visibility inside a customer (criteria 1, 2 and 3)', () => {
  it('common user sees only own tickets of released units; manager sees all of released units', async () => {
    const comum = await usuarioCliente(a);
    const colega = await usuarioCliente(a);
    const gestor = await usuarioCliente(a, true);

    const proprio = await criarChamado(a, { solicitanteId: comum.id });
    const doColega = await criarChamado(a, { solicitanteId: colega.id });
    const semSolicitante = await criarChamado(a);
    const outraUnidade = await criarChamado(
      { id: a.id, unidadeId: unidadeA2 },
      { solicitanteId: comum.id },
    );
    const semUnidadeProprio = await criarChamado(a, { unidadeId: null, solicitanteId: comum.id });
    const semUnidadeAlheio = await criarChamado(a, { unidadeId: null });
    const deOutroCliente = await criarChamado(b);

    expect(await idsVistos(comum.id)).toEqual([proprio.id, semUnidadeProprio.id].sort());
    expect(await idsVistos(gestor.id)).toEqual([proprio.id, doColega.id, semSolicitante.id].sort());
    // Never by id: other unit, other customer, ticket without unit of someone else.
    for (const id of [outraUnidade.id, deOutroCliente.id, semUnidadeAlheio.id]) {
      for (const u of [comum, gestor]) {
        expect(
          await comoApp(u.id, (tx) => tx.select().from(chamados).where(eq(chamados.id, id))),
        ).toEqual([]);
      }
    }
  });

  it('a manager of customer A is a common nobody for customer B', async () => {
    const gestorA = await usuarioCliente(a, true);
    await criarChamado(b);
    expect(await idsVistos(gestorA.id)).toEqual([]);
  });

  it('a deactivated customer user sees nothing', async () => {
    const u = await usuarioCliente(a);
    await criarChamado(a, { solicitanteId: u.id });
    await owner.db.update(usuarios).set({ ativo: false }).where(eq(usuarios.id, u.id));
    expect(await idsVistos(u.id)).toEqual([]);
  });

  it('machines: only released units, never another customer', async () => {
    const u = await usuarioCliente(a);
    const m1 = await criarMaquina(a);
    await criarMaquina({ id: a.id, unidadeId: unidadeA2 });
    await criarMaquina(b);
    const vistas = await comoApp(u.id, (tx) => tx.select({ id: maquinas.id }).from(maquinas));
    expect(vistas.map((m) => m.id)).toEqual([m1.id]);
  });
});

describe('customer opens a ticket (database rules)', () => {
  const base = (c: Cliente, solicitanteId: string) => ({
    clienteId: c.id,
    unidadeId: c.unidadeId,
    solicitanteId,
    titulo: 'Sem internet no financeiro',
    descricao: 'Desde as 8h.',
    urgenciaDeclarada: 'alta' as const,
    prazoPrimeiroAtendimento: new Date(Date.now() + 4 * 3_600_000),
  });

  it('opens in a released unit, as themself', async () => {
    const u = await usuarioCliente(a);
    const [ch] = await comoApp(u.id, (tx) => tx.insert(chamados).values(base(a, u.id)).returning());
    expect(ch?.status).toBe('aberto');
  });

  it('is refused for another customer, an unreleased unit, someone else, or internal fields', async () => {
    const u = await usuarioCliente(a);
    const outro = await usuarioCliente(a);
    const tec = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    const casos = [
      base(b, u.id),
      { ...base(a, u.id), unidadeId: unidadeA2 },
      base(a, outro.id),
      { ...base(a, u.id), responsavelId: tec.id },
      { ...base(a, u.id), status: 'em_atendimento' as const },
      { ...base(a, u.id), urgenciaConfirmada: 'baixa' as const },
    ];
    for (const valores of casos) {
      await erroDoBanco(comoApp(u.id, (tx) => tx.insert(chamados).values(valores)));
    }
    expect(await owner.db.select().from(chamados)).toEqual([]);
  });

  it('refuses a machine of an unreleased unit', async () => {
    const u = await usuarioCliente(a);
    const m = await criarMaquina({ id: a.id, unidadeId: unidadeA2 });
    await erroDoBanco(
      comoApp(u.id, (tx) => tx.insert(chamados).values({ ...base(a, u.id), maquinaId: m.id })),
    );
  });

  it('criterion 19: the 21st ticket in one hour is refused', async () => {
    const u = await usuarioCliente(a);
    for (let i = 0; i < 20; i++) {
      await criarChamado(a, { solicitanteId: u.id, abertoEm: new Date(Date.now() - 30 * 60_000) });
    }
    expect(
      await erroDoBanco(comoApp(u.id, (tx) => tx.insert(chamados).values(base(a, u.id)))),
    ).toContain('limite_chamados_hora');
    // Older than one hour does not count.
    await owner.db
      .update(chamados)
      .set({ abertoEm: new Date(Date.now() - 2 * 3_600_000) })
      .where(eq(chamados.solicitanteId, u.id));
    await comoApp(u.id, (tx) => tx.insert(chamados).values(base(a, u.id)));
  });
});

describe('customer confirms or reopens (database rules)', () => {
  it('confirms a resolved ticket but cannot edit anything else', async () => {
    const u = await usuarioCliente(a);
    const ch = await criarChamado(a, { solicitanteId: u.id });
    await owner.db.update(chamados).set({ status: 'resolvido' }).where(eq(chamados.id, ch.id));

    await erroDoBanco(
      comoApp(u.id, (tx) =>
        tx
          .update(chamados)
          .set({ status: 'fechado', titulo: 'outro' })
          .where(eq(chamados.id, ch.id)),
      ),
    );
    await comoApp(u.id, (tx) =>
      tx
        .update(chamados)
        .set({ status: 'fechado', fechadoEm: new Date() })
        .where(eq(chamados.id, ch.id)),
    );
    const [depois] = await owner.db.select().from(chamados).where(eq(chamados.id, ch.id));
    expect(depois?.status).toBe('fechado');
  });

  it('cannot move a ticket that is still being handled', async () => {
    const u = await usuarioCliente(a);
    const ch = await criarChamado(a, { solicitanteId: u.id });
    await erroDoBanco(
      comoApp(u.id, (tx) =>
        tx.update(chamados).set({ status: 'resolvido' }).where(eq(chamados.id, ch.id)),
      ),
    );
  });

  it("cannot touch a colleague's ticket (common user)", async () => {
    const u = await usuarioCliente(a);
    const colega = await usuarioCliente(a);
    const ch = await criarChamado(a, { solicitanteId: colega.id });
    await owner.db.update(chamados).set({ status: 'resolvido' }).where(eq(chamados.id, ch.id));
    await comoApp(u.id, (tx) =>
      tx.update(chamados).set({ status: 'fechado' }).where(eq(chamados.id, ch.id)),
    );
    const [depois] = await owner.db.select().from(chamados).where(eq(chamados.id, ch.id));
    expect(depois?.status).toBe('resolvido');
  });
});

describe('comments and events written by customers', () => {
  it('a customer comment is always public; internal comments are refused', async () => {
    const u = await usuarioCliente(a);
    const ch = await criarChamado(a, { solicitanteId: u.id });
    await comoApp(u.id, (tx) =>
      tx
        .insert(chamadoComentarios)
        .values({ chamadoId: ch.id, clienteId: a.id, autorId: u.id, texto: 'oi', interno: false }),
    );
    await erroDoBanco(
      comoApp(u.id, (tx) =>
        tx
          .insert(chamadoComentarios)
          .values({ chamadoId: ch.id, clienteId: a.id, autorId: u.id, texto: 'x', interno: true }),
      ),
    );
  });

  it('a customer cannot comment on a ticket they cannot see', async () => {
    const u = await usuarioCliente(a);
    const alheio = await criarChamado(b);
    await erroDoBanco(
      comoApp(u.id, (tx) =>
        tx.insert(chamadoComentarios).values({
          chamadoId: alheio.id,
          clienteId: b.id,
          autorId: u.id,
          texto: 'x',
          interno: false,
        }),
      ),
    );
  });

  it('a customer writes only confirmation/reopening events', async () => {
    const u = await usuarioCliente(a);
    const ch = await criarChamado(a, { solicitanteId: u.id });
    await comoApp(u.id, (tx) =>
      tx
        .insert(chamadoEventos)
        .values({ chamadoId: ch.id, clienteId: a.id, tipo: 'confirmado', autorId: u.id }),
    );
    await erroDoBanco(
      comoApp(u.id, (tx) =>
        tx
          .insert(chamadoEventos)
          .values({ chamadoId: ch.id, clienteId: a.id, tipo: 'escalonado', autorId: u.id }),
      ),
    );
  });
});

describe('attachments (criteria 1, 2, 8 and 9 at the database level)', () => {
  it('follow the ticket visibility', async () => {
    const u = await usuarioCliente(a);
    const tec = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    const proprio = await criarChamado(a, { solicitanteId: u.id });
    const outraUnidade = await criarChamado(
      { id: a.id, unidadeId: unidadeA2 },
      { solicitanteId: u.id },
    );
    const outroCliente = await criarChamado(b);
    const x = await anexo(proprio, u.id);
    await anexo(outraUnidade, tec.id);
    await anexo(outroCliente, tec.id);
    const vistos = await comoApp(u.id, (tx) => tx.select().from(chamadoAnexos));
    expect(vistos.map((v) => v.id)).toEqual([x.id]);
    const tecVe = await comoApp(tec.id, (tx) => tx.select().from(chamadoAnexos));
    expect(tecVe.map((v) => v.clienteId).sort()).toEqual([a.id, a.id]);
  });

  it('the application inserts only pending files and can never change or delete them', async () => {
    const u = await usuarioCliente(a);
    const ch = await criarChamado(a, { solicitanteId: u.id });
    const valores = {
      chamadoId: ch.id,
      clienteId: a.id,
      enviadoPorId: u.id,
      nomeOriginal: 'nota.pdf',
      tipoMime: 'application/pdf' as const,
      tamanho: 100,
      metadadosRemovidosEm: new Date(),
    };
    await erroDoBanco(
      comoApp(u.id, (tx) =>
        tx.insert(chamadoAnexos).values({
          ...valores,
          statusVerificacao: 'aprovado',
          verificadoEm: new Date(),
        }),
      ),
    );
    const [x] = await comoApp(u.id, (tx) => tx.insert(chamadoAnexos).values(valores).returning());
    await erroDoBanco(
      comoApp(u.id, (tx) =>
        tx
          .update(chamadoAnexos)
          .set({ statusVerificacao: 'aprovado', verificadoEm: new Date() })
          .where(eq(chamadoAnexos.id, x!.id)),
      ),
    );
    await erroDoBanco(
      comoApp(u.id, (tx) => tx.delete(chamadoAnexos).where(eq(chamadoAnexos.id, x!.id))),
    );
  });

  it('only the verification job sets the result, once', async () => {
    const u = await usuarioCliente(a);
    const x = await anexo(await criarChamado(a, { solicitanteId: u.id }), u.id);
    await sistema.db
      .update(chamadoAnexos)
      .set({
        statusVerificacao: 'bloqueado',
        motivoBloqueio: 'Eicar-Test-Signature',
        verificadoEm: new Date(),
      })
      .where(eq(chamadoAnexos.id, x.id));
    expect(
      await erroDoBanco(
        sistema.db
          .update(chamadoAnexos)
          .set({ statusVerificacao: 'aprovado', motivoBloqueio: null })
          .where(eq(chamadoAnexos.id, x.id)),
      ),
    ).toContain('anexo_imutavel');
    // The job cannot rename or move the file either (column grants).
    await erroDoBanco(
      sistema.db.update(chamadoAnexos).set({ nomeOriginal: 'x' }).where(eq(chamadoAnexos.id, x.id)),
    );
  });

  it('criterion 8: 10 MB per file, 25 MB and 5 files per ticket', async () => {
    const u = await usuarioCliente(a);
    const ch = await criarChamado(a, { solicitanteId: u.id });
    expect(await erroDoBanco(anexo(ch, u.id, 10 * MB + 1))).toContain('anexo_grande_demais');
    await anexo(ch, u.id, 10 * MB);
    await anexo(ch, u.id, 10 * MB);
    expect(await erroDoBanco(anexo(ch, u.id, 5 * MB + 1))).toContain('anexos_tamanho_chamado');
    await anexo(ch, u.id, 5 * MB);
    const outro = await criarChamado(a, { solicitanteId: u.id });
    for (let i = 0; i < 5; i++) await anexo(outro, u.id);
    expect(await erroDoBanco(anexo(outro, u.id))).toContain('anexos_por_chamado');
  });
});

describe('LGPD requests (criterion 20, database level)', () => {
  async function pedir(usuarioId: string, c: Cliente) {
    const [s] = await comoApp(usuarioId, (tx) =>
      tx
        .insert(solicitacoesLgpd)
        .values({ clienteId: c.id, usuarioId, tipo: 'exclusao' })
        .returning(),
    );
    return s!;
  }

  it('the user sees only their own requests; the manager does not see colleagues', async () => {
    const u = await usuarioCliente(a);
    const gestor = await usuarioCliente(a, true);
    const deB = await usuarioCliente(b);
    const s = await pedir(u.id, a);
    await pedir(deB.id, b);
    expect(
      (await comoApp(u.id, (tx) => tx.select().from(solicitacoesLgpd))).map((x) => x.id),
    ).toEqual([s.id]);
    expect(await comoApp(gestor.id, (tx) => tx.select().from(solicitacoesLgpd))).toEqual([]);
  });

  it('cannot be created for someone else, another customer, or already handled', async () => {
    const u = await usuarioCliente(a);
    const outro = await usuarioCliente(a);
    for (const valores of [
      { clienteId: a.id, usuarioId: outro.id, tipo: 'copia' as const },
      { clienteId: b.id, usuarioId: u.id, tipo: 'copia' as const },
      {
        clienteId: a.id,
        usuarioId: u.id,
        tipo: 'copia' as const,
        status: 'concluida' as const,
        concluidaEm: new Date(),
      },
      { clienteId: a.id, usuarioId: u.id, tipo: 'copia' as const, observacoesInternas: 'x' },
    ]) {
      await erroDoBanco(comoApp(u.id, (tx) => tx.insert(solicitacoesLgpd).values(valores)));
    }
  });

  it('only the team with the permission reads and updates; each update is audited; no delete', async () => {
    const u = await usuarioCliente(a);
    const s = await pedir(u.id, a);
    const tec = await criarUsuario({ perfis: ['tecnico_amplo'] });
    const gestorLoja = await criarUsuario({ perfis: ['gestor'] });
    expect(await comoApp(tec.id, (tx) => tx.select().from(solicitacoesLgpd))).toEqual([]);
    // The customer cannot update their own request.
    await comoApp(u.id, (tx) =>
      tx
        .update(solicitacoesLgpd)
        .set({ status: 'em_andamento' })
        .where(eq(solicitacoesLgpd.id, s.id)),
    );
    expect((await owner.db.select().from(solicitacoesLgpd))[0]?.status).toBe('aberta');

    await comoApp(gestorLoja.id, (tx) =>
      tx
        .update(solicitacoesLgpd)
        .set({ status: 'em_andamento', observacoesInternas: 'Mantidos chamados (retenção).' })
        .where(eq(solicitacoesLgpd.id, s.id)),
    );
    // Step 13: "concluída" is no longer reachable by a plain update (only by the copy/deletion
    // functions); a refusal with a reason closes the request the same way for this check.
    await comoApp(gestorLoja.id, (tx) =>
      tx
        .update(solicitacoesLgpd)
        .set({
          status: 'recusada',
          concluidaEm: new Date(),
          motivoRecusa: 'Os chamados precisam ser mantidos por retenção.',
        })
        .where(eq(solicitacoesLgpd.id, s.id)),
    );
    const [reg] = await owner.db
      .select()
      .from(auditoria)
      .where(eq(auditoria.acao, 'solicitacao_lgpd_atualizada'));
    expect(reg?.usuarioId).toBe(gestorLoja.id);
    expect(JSON.stringify(reg?.detalhes)).not.toContain('retenção');
    // Concluded requests are frozen; nobody deletes.
    await erroDoBanco(
      comoApp(gestorLoja.id, (tx) =>
        tx
          .update(solicitacoesLgpd)
          .set({ observacoesInternas: 'y' })
          .where(eq(solicitacoesLgpd.id, s.id)),
      ),
    );
    await erroDoBanco(
      comoApp(gestorLoja.id, (tx) =>
        tx.delete(solicitacoesLgpd).where(eq(solicitacoesLgpd.id, s.id)),
      ),
    );
  });
});

describe('customer manager (gerenciar_equipe_cliente, criteria 13 and 14)', () => {
  const permissoesDe = async (id: string) =>
    (await comoApp(id, (tx) => tx.execute<{ p: string[] }>(sql`select app_permissoes() as p`)))
      .rows[0]!.p;

  it('the permission comes only from the manager link', async () => {
    const gestor = await usuarioCliente(a, true);
    const comum = await usuarioCliente(a);
    const comConcessao = await criarUsuario({
      perfis: ['cliente'],
      clientes: [a.id],
      individuais: [{ permissao: 'gerenciar_equipe_cliente', concedida: true }],
    });
    const admin = await criarUsuario({ perfis: ['admin'] });
    expect(await permissoesDe(gestor.id)).toContain('gerenciar_equipe_cliente');
    for (const u of [comum, comConcessao, admin]) {
      expect(await permissoesDe(u.id)).not.toContain('gerenciar_equipe_cliente');
    }
  });

  async function convidar(por: string, valores: Partial<typeof convites.$inferInsert>) {
    const [perfilCliente] = await owner.db
      .select()
      .from(perfis)
      .where(eq(perfis.codigo, 'cliente'));
    return comoApp(por, (tx) =>
      tx.insert(convites).values({
        email: `${randomUUID()}@teste.local`,
        clienteId: a.id,
        perfilId: perfilCliente!.id,
        criadoPorId: por,
        tokenHash: randomUUID(),
        expiraEm: new Date(Date.now() + 3_600_000),
        unidadeIds: [a.unidadeId],
        ...valores,
      }),
    );
  }

  it('invites only with the customer profile, into own customer and own units', async () => {
    const gestor = await usuarioCliente(a, true);
    const comum = await usuarioCliente(a);
    await convidar(gestor.id, {});
    const [perfilTecnico] = await owner.db
      .select()
      .from(perfis)
      .where(eq(perfis.codigo, 'tecnico'));
    await erroDoBanco(convidar(gestor.id, { perfilId: perfilTecnico!.id }));
    await erroDoBanco(convidar(gestor.id, { clienteId: null, unidadeIds: [] }));
    await erroDoBanco(convidar(gestor.id, { clienteId: b.id, unidadeIds: [b.unidadeId] }));
    await erroDoBanco(convidar(gestor.id, { unidadeIds: [unidadeA2] }));
    await erroDoBanco(convidar(gestor.id, { unidadeIds: [] }));
    await erroDoBanco(convidar(comum.id, {}));
  });

  it('accepting the invitation links the released units', async () => {
    const gestor = await usuarioCliente(a, true);
    const token = randomUUID();
    await convidar(gestor.id, { tokenHash: token });
    const r = await comoApp(null, (tx) =>
      tx.execute<{ id: string }>(
        sql`select aceitar_convite(${token}, 'Colega', 'hash', null) as id`,
      ),
    );
    const novo = r.rows[0]!.id;
    const m = await criarMaquina(a);
    await criarMaquina({ id: a.id, unidadeId: unidadeA2 });
    expect((await comoApp(novo, (tx) => tx.select().from(maquinas))).map((x) => x.id)).toEqual([
      m.id,
    ]);
  });

  async function sessao(usuarioId: string) {
    await owner.db.insert(sessoesLogin).values({
      usuarioId,
      tokenHash: randomUUID(),
      dispositivo: 'd',
      expiraEm: new Date(Date.now() + 3_600_000),
    });
  }
  const desativar = (por: string, alvo: string) =>
    comoApp(por, (tx) =>
      tx.execute<{ ok: boolean }>(sql`select gestor_desativar_usuario(${alvo}, null) as ok`),
    ).then((r) => r.rows[0]!.ok);

  it('deactivates a colleague and revokes the sessions at once', async () => {
    const gestor = await usuarioCliente(a, true);
    const colega = await usuarioCliente(a);
    await sessao(colega.id);
    expect(await desativar(gestor.id, colega.id)).toBe(true);
    const [u] = await owner.db.select().from(usuarios).where(eq(usuarios.id, colega.id));
    expect(u?.ativo).toBe(false);
    const abertas = await owner.db
      .select()
      .from(sessoesLogin)
      .where(and(eq(sessoesLogin.usuarioId, colega.id), sql`${sessoesLogin.revogadaEm} is null`));
    expect(abertas).toEqual([]);
  });

  it('cannot deactivate themself, another manager, the team, another customer, or as a common user', async () => {
    const gestor = await usuarioCliente(a, true);
    const outroGestor = await usuarioCliente(a, true);
    const comum = await usuarioCliente(a);
    const deB = await usuarioCliente(b);
    const tec = await criarUsuario({ perfis: ['tecnico_amplo'] });
    for (const alvo of [gestor, outroGestor, deB, tec]) {
      expect(await desativar(gestor.id, alvo.id)).toBe(false);
    }
    const colega = await usuarioCliente(a);
    expect(await desativar(comum.id, colega.id)).toBe(false);
    const ativos = await owner.db.select().from(usuarios).where(eq(usuarios.ativo, false));
    expect(ativos).toEqual([]);
  });

  it('"Acessos": the manager sees customer actions of own customer only, never team actions', async () => {
    const gestor = await usuarioCliente(a, true);
    const comum = await usuarioCliente(a);
    const deB = await usuarioCliente(b);
    const tec = await criarUsuario({ perfis: ['tecnico_amplo'] });
    await owner.db.insert(auditoria).values([
      { acao: 'login_sucesso', usuarioId: comum.id, clienteId: a.id },
      { acao: 'chamado_aberto', usuarioId: comum.id, clienteId: a.id },
      { acao: 'login_sucesso', usuarioId: deB.id, clienteId: b.id },
      { acao: 'chamado_comentado', usuarioId: tec.id, clienteId: a.id },
      { acao: 'dado_sensivel_visualizado', usuarioId: tec.id, clienteId: a.id },
      { acao: 'solicitacao_lgpd_criada', usuarioId: comum.id, clienteId: a.id },
    ]);
    // Step 14: the manager no longer reads the audit table at all (that would expose the IP).
    // What the panel may show comes only from portal_acessos(), which the manager alone can call.
    expect(await comoApp(gestor.id, (tx) => tx.select().from(auditoria))).toEqual([]);
    const { sql } = await import('drizzle-orm');
    const painel = await comoApp(gestor.id, (tx) =>
      tx.execute(sql`select acao from portal_acessos(200)`),
    );
    expect((painel.rows as { acao: string }[]).map((v) => v.acao).sort()).toEqual([
      'chamado_aberto',
      'login_sucesso',
    ]);
    expect(await comoApp(comum.id, (tx) => tx.select().from(auditoria))).toEqual([]);
    expect(
      (await comoApp(comum.id, (tx) => tx.execute(sql`select acao from portal_acessos(200)`))).rows,
    ).toEqual([]);
  });
});

describe('WhatsApp consent (criterion 23, database level)', () => {
  it('withdrawal keeps the consent date; team accounts never hold consent', async () => {
    const u = await usuarioCliente(a);
    const aceite = new Date(Date.now() - 60_000);
    await owner.db
      .update(usuarios)
      .set({ consentimentoWhatsappEm: aceite })
      .where(eq(usuarios.id, u.id));
    await owner.db
      .update(usuarios)
      .set({ consentimentoWhatsappRetiradoEm: new Date() })
      .where(eq(usuarios.id, u.id));
    // Withdrawal without a consent date is impossible.
    await erroDoBanco(
      owner.db.update(usuarios).set({ consentimentoWhatsappEm: null }).where(eq(usuarios.id, u.id)),
    );
    const tec = await criarUsuario({ perfis: ['tecnico'] });
    await erroDoBanco(
      owner.db
        .update(usuarios)
        .set({ consentimentoWhatsappEm: new Date() })
        .where(eq(usuarios.id, tec.id)),
    );
  });
});
