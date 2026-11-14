// Scheduled and repeated actions, at the database (2026-11-14, migration 0061; docs/superpowers/specs/2026-11-14-agendar-acoes-design.md):
// the team creates a schedule through functions that check the permission and the customer; the minute job (the system role) opens the
// occurrence that is due, asks the action on the machines that are online (at most 5 per minute, once per machine per occurrence, in the
// name of the person who created it, by the same rules as the screen) and, when the window closes, records the machines that did not run.
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  comoApp,
  criarCliente,
  criarMaquina,
  criarUsuario,
  encerrarConexoes,
  erroDoBanco,
  limparBanco,
  owner,
  sistema,
} from './helpers/db.js';
import { agentes } from '../src/db/schema.js';

afterAll(encerrarConexoes);

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let cliente: Cliente;
let outro: Cliente;
let gestor: { id: string };
let tecnico: { id: string };
let semPermissao: { id: string };

beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  outro = await criarCliente('Escritório B');
  await owner.db.execute(sql`update clientes set acoes_remotas_ativas = true`);
  gestor = await criarUsuario({ perfis: ['gestor'] });
  tecnico = await criarUsuario({
    perfis: ['tecnico'],
    carteira: [cliente.id],
    individuais: [{ permissao: 'executar_acoes_remotas', concedida: true }],
  });
  semPermissao = await criarUsuario({ perfis: ['tecnico'], carteira: [cliente.id] });
});

const hex64 = () => (randomUUID() + randomUUID()).replaceAll('-', '');
/** A machine of the customer that talked to the server a moment ago, with an active agent. */
async function maquinaOnline(c: Cliente = cliente, plataforma = 'windows-amd64') {
  const m = await criarMaquina(c, {
    statusAgente: 'com_agente',
    ultimoContatoEm: new Date(),
    ativo: true,
  });
  await owner.db.insert(agentes).values({
    maquinaId: m.id,
    clienteId: c.id,
    tokenHash: hex64(),
    impressaoHash: hex64(),
    versao: '0.21.0',
    plataforma,
  });
  return m;
}
const ficarOffline = (id: string) =>
  owner.pool.query(
    `update maquinas set ultimo_contato_em = now() - interval '2 hours' where id = $1`,
    [id],
  );
const ficarOnline = (id: string) =>
  owner.pool.query(`update maquinas set ultimo_contato_em = now() where id = $1`, [id]);

interface Pedido {
  cliente?: string;
  nome?: string | null;
  acao?: string;
  alvo?: 'todas' | 'selecionadas';
  maquinas?: string[] | null;
  repeticao?: string;
  hora?: string;
  data?: string | null;
  diaSemana?: number | null;
  diaMes?: number | null;
  janela?: number;
}
/** Creates a schedule as a user of the application; resolves to its id. */
function agendar(usuarioId: string, p: Pedido = {}) {
  return comoApp(usuarioId, async (tx) => {
    const maquinas = p.maquinas
      ? p.maquinas.length
        ? sql`array[${sql.join(
            p.maquinas.map((m) => sql`${m}::uuid`),
            sql`, `,
          )}]::uuid[]`
        : sql`'{}'::uuid[]`
      : sql`null::uuid[]`;
    const r = await tx.execute<{ id: string }>(sql`
      select agendamento_criar(${p.cliente ?? cliente.id}::uuid, ${p.nome ?? null}::text, ${p.acao ?? 'correcao_rapida'}::text, ${p.alvo ?? 'todas'}::text,
        ${maquinas}, ${p.repeticao ?? 'diaria'}::text, ${p.hora ?? '22:00'}::text, ${p.data ?? null}::date, ${p.diaSemana ?? null}::integer,
        ${p.diaMes ?? null}::integer, ${p.janela ?? 8}::integer) as id`);
    return r.rows[0]!.id;
  });
}
const rodar = async (
  funcao: 'agendamentos_abrir' | 'agendamentos_pedir' | 'agendamentos_fechar',
) => {
  const r = await sistema.db.execute<{ n: number }>(sql.raw(`select ${funcao}()::integer as n`));
  return r.rows[0]!.n;
};
/** Makes the schedule due now (the minute job only looks at `proxima_em`). */
const vencer = (id: string) =>
  owner.pool.query(
    `update agendamentos set proxima_em = now() - interval '1 minute' where id = $1`,
    [id],
  );
const consulta = async <T extends Record<string, unknown>>(texto: string, args: unknown[] = []) =>
  (await owner.pool.query(texto, args)).rows as T[];
const execucoes = (agendamentoId: string) =>
  consulta<{
    maquina_id: string;
    resultado: string;
    motivo: string | null;
    acao_id: string | null;
  }>(
    `select e.maquina_id, e.resultado, e.motivo, e.acao_id from agendamento_execucoes e
       join agendamento_ocorrencias o on o.id = e.ocorrencia_id where o.agendamento_id = $1 order by e.criado_em, e.id`,
    [agendamentoId],
  );
const depoisDeAmanha = () => new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);

describe('a próxima ocorrência (horário de Brasília)', () => {
  const proxima = async (
    repeticao: string,
    hora: string,
    apos: string,
    extra: { data?: string; dow?: number; dom?: number } = {},
  ) => {
    const r = await owner.pool.query<{ p: Date | null }>(
      `select agendamento_proxima($1, $2, $3::date, $4::integer, $5::integer, $6::timestamptz) as p`,
      [repeticao, hora, extra.data ?? null, extra.dow ?? null, extra.dom ?? null, apos],
    );
    return r.rows[0]!.p?.toISOString() ?? null;
  };

  it('todo dia: hoje se a hora ainda não passou, amanhã se já passou (22:00 em Brasília = 01:00 UTC)', async () => {
    expect(await proxima('diaria', '22:00', '2026-11-14T21:00:00-03:00')).toBe(
      '2026-11-15T01:00:00.000Z',
    );
    expect(await proxima('diaria', '22:00', '2026-11-14T23:00:00-03:00')).toBe(
      '2026-11-16T01:00:00.000Z',
    );
    // exactly on the time counts as already gone: the next one is tomorrow
    expect(await proxima('diaria', '22:00', '2026-11-14T22:00:00-03:00')).toBe(
      '2026-11-16T01:00:00.000Z',
    );
  });

  it('toda semana: o próximo dia da semana pedido (0 = domingo); no mesmo dia depois da hora, só na semana seguinte', async () => {
    // 2026-11-14 is a Saturday
    expect(await proxima('semanal', '08:30', '2026-11-14T12:00:00-03:00', { dow: 1 })).toBe(
      '2026-11-16T11:30:00.000Z',
    );
    expect(await proxima('semanal', '08:30', '2026-11-14T07:00:00-03:00', { dow: 6 })).toBe(
      '2026-11-14T11:30:00.000Z',
    );
    expect(await proxima('semanal', '08:30', '2026-11-14T12:00:00-03:00', { dow: 6 })).toBe(
      '2026-11-21T11:30:00.000Z',
    );
    expect(await proxima('semanal', '08:30', '2026-11-14T12:00:00-03:00', { dow: 0 })).toBe(
      '2026-11-15T11:30:00.000Z',
    );
  });

  it('todo mês: o dia do mês pedido, neste mês se ainda não passou, senão no próximo (virando o ano)', async () => {
    expect(await proxima('mensal', '22:00', '2026-11-14T12:00:00-03:00', { dom: 15 })).toBe(
      '2026-11-16T01:00:00.000Z',
    );
    expect(await proxima('mensal', '22:00', '2026-11-14T12:00:00-03:00', { dom: 5 })).toBe(
      '2026-12-06T01:00:00.000Z',
    );
    expect(await proxima('mensal', '22:00', '2026-12-20T12:00:00-03:00', { dom: 10 })).toBe(
      '2027-01-11T01:00:00.000Z',
    );
    expect(await proxima('mensal', '22:00', '2027-01-30T12:00:00-03:00', { dom: 28 })).toBe(
      '2027-03-01T01:00:00.000Z',
    );
  });

  it('uma vez: só a data pedida; depois dela não há próxima', async () => {
    expect(
      await proxima('uma_vez', '22:00', '2026-11-14T12:00:00-03:00', { data: '2026-12-01' }),
    ).toBe('2026-12-02T01:00:00.000Z');
    expect(
      await proxima('uma_vez', '22:00', '2026-12-02T12:00:00-03:00', { data: '2026-12-01' }),
    ).toBeNull();
  });
});

describe('criar, pausar e apagar um agendamento', () => {
  it('quem pode pedir ações no cliente cria; a próxima ocorrência já vem calculada e fica na auditoria sem dados da máquina', async () => {
    const id = await agendar(tecnico.id, { nome: 'Limpeza da madrugada' });
    const [a] = await consulta<{
      cliente_id: string;
      acao: string;
      ativo: boolean;
      criado_por_id: string;
      proxima_em: Date;
      janela_horas: number;
    }>(`select * from agendamentos where id = $1`, [id]);
    expect(a).toMatchObject({
      cliente_id: cliente.id,
      acao: 'correcao_rapida',
      ativo: true,
      criado_por_id: tecnico.id,
      janela_horas: 8,
    });
    expect(a!.proxima_em.getTime()).toBeGreaterThan(Date.now());
    expect(
      await consulta(
        `select 1 from auditoria where acao = 'agendamento_criado' and cliente_id = $1 and usuario_id = $2`,
        [cliente.id, tecnico.id],
      ),
    ).toHaveLength(1);
  });

  it('sem a permissão, ou em cliente fora da carteira, é recusado', async () => {
    expect(await erroDoBanco(agendar(semPermissao.id))).toMatch(/sem_permissao/);
    expect(await erroDoBanco(agendar(tecnico.id, { cliente: outro.id }))).toMatch(/sem_permissao/);
    const portal = await criarUsuario({ perfis: ['cliente'], clientes: [cliente.id] });
    expect(await erroDoBanco(agendar(portal.id))).toMatch(/sem_permissao/);
    expect(await consulta(`select 1 from agendamentos`)).toHaveLength(0);
  });

  it('só as cinco ações de leitura e reparo; nunca reiniciar, renomear, desinstalar ou papel de parede', async () => {
    for (const acao of [
      'reiniciar',
      'renomear_computador',
      'programa_desinstalar',
      'servico_parar',
      'papel_de_parede_aplicar',
      'limpar_temporarios',
      'nao_existe',
    ]) {
      expect(await erroDoBanco(agendar(gestor.id, { acao })), acao).toMatch(/acao_invalida/);
    }
    for (const acao of [
      'gerar_nfo',
      'correcao_rapida',
      'correcao_profunda',
      'windows_update_buscar',
      'medir_temperatura',
    ]) {
      await agendar(gestor.id, { acao });
    }
  });

  it('as máquinas escolhidas são do mesmo cliente; "uma vez" não vale no passado; os campos de cada repetição são conferidos', async () => {
    const minha = await maquinaOnline();
    const alheia = await maquinaOnline(outro);
    expect(
      await erroDoBanco(
        agendar(gestor.id, { alvo: 'selecionadas', maquinas: [minha.id, alheia.id] }),
      ),
    ).toMatch(/maquina_de_outro_cliente/);
    expect(await erroDoBanco(agendar(gestor.id, { alvo: 'selecionadas', maquinas: [] }))).toMatch(
      /acao_invalida/,
    );
    expect(await erroDoBanco(agendar(gestor.id, { alvo: 'todas', maquinas: [minha.id] }))).toMatch(
      /acao_invalida/,
    );
    expect(
      await erroDoBanco(agendar(gestor.id, { repeticao: 'uma_vez', data: '2020-01-01' })),
    ).toMatch(/no_passado/);
    expect(await erroDoBanco(agendar(gestor.id, { repeticao: 'uma_vez' }))).toMatch(
      /acao_invalida/,
    );
    expect(await erroDoBanco(agendar(gestor.id, { repeticao: 'semanal' }))).toMatch(
      /acao_invalida/,
    );
    expect(await erroDoBanco(agendar(gestor.id, { repeticao: 'mensal', diaMes: 29 }))).toMatch(
      /acao_invalida/,
    );
    expect(await erroDoBanco(agendar(gestor.id, { hora: '24:00' }))).toMatch(/acao_invalida/);
    expect(await erroDoBanco(agendar(gestor.id, { janela: 13 }))).toMatch(/acao_invalida/);
    await agendar(gestor.id, { alvo: 'selecionadas', maquinas: [minha.id] });
    await agendar(gestor.id, { repeticao: 'uma_vez', data: depoisDeAmanha() });
  });

  it('pausar tira a próxima ocorrência da fila e retomar calcula outra a partir de agora; apagar esconde, mas guarda', async () => {
    const id = await agendar(gestor.id);
    await comoApp(gestor.id, (tx) =>
      tx.execute(sql`select agendamento_pausar(${id}::uuid, false)`),
    );
    expect(
      (await consulta<{ ativo: boolean }>(`select ativo from agendamentos where id = $1`, [id]))[0]!
        .ativo,
    ).toBe(false);
    await comoApp(gestor.id, (tx) => tx.execute(sql`select agendamento_pausar(${id}::uuid, true)`));
    const [a] = await consulta<{ ativo: boolean; proxima_em: Date }>(
      `select ativo, proxima_em from agendamentos where id = $1`,
      [id],
    );
    expect(a!.ativo).toBe(true);
    expect(a!.proxima_em.getTime()).toBeGreaterThan(Date.now());
    await comoApp(gestor.id, (tx) => tx.execute(sql`select agendamento_apagar(${id}::uuid)`));
    const [b] = await consulta<{ ativo: boolean; apagado_em: Date | null }>(
      `select ativo, apagado_em from agendamentos where id = $1`,
      [id],
    );
    expect(b!.ativo).toBe(false);
    expect(b!.apagado_em).not.toBeNull();
    expect(
      await consulta(
        `select 1 from auditoria where acao in ('agendamento_alterado', 'agendamento_apagado')`,
      ),
    ).toHaveLength(3);
    // a deleted schedule cannot come back
    expect(
      await erroDoBanco(
        comoApp(gestor.id, (tx) => tx.execute(sql`select agendamento_pausar(${id}::uuid, true)`)),
      ),
    ).toMatch(/nao_encontrado/);
  });

  it('quem não vê o cliente nem enxerga nem mexe no agendamento dele', async () => {
    const id = await agendar(gestor.id);
    const estranho = await criarUsuario({
      perfis: ['tecnico'],
      carteira: [outro.id],
      individuais: [{ permissao: 'executar_acoes_remotas', concedida: true }],
    });
    const vistos = await comoApp(estranho.id, (tx) => tx.execute(sql`select id from agendamentos`));
    expect(vistos.rows).toHaveLength(0);
    expect(
      await erroDoBanco(
        comoApp(estranho.id, (tx) =>
          tx.execute(sql`select agendamento_pausar(${id}::uuid, false)`),
        ),
      ),
    ).toMatch(/nao_encontrado|sem_permissao/);
    expect(
      await erroDoBanco(
        comoApp(estranho.id, (tx) => tx.execute(sql`select agendamento_apagar(${id}::uuid)`)),
      ),
    ).toMatch(/nao_encontrado|sem_permissao/);
    const portal = await criarUsuario({ perfis: ['cliente'], clientes: [cliente.id] });
    expect(
      (await comoApp(portal.id, (tx) => tx.execute(sql`select id from agendamentos`))).rows,
    ).toHaveLength(0);
    // the application role cannot write the tables by itself
    for (const comando of [
      sql`insert into agendamentos (cliente_id, acao) values (${cliente.id}::uuid, 'correcao_rapida')`,
      sql`update agendamentos set ativo = false`,
      sql`delete from agendamentos`,
      sql`delete from agendamento_ocorrencias`,
      sql`delete from agendamento_execucoes`,
    ]) {
      expect(await erroDoBanco(comoApp(gestor.id, (tx) => tx.execute(comando)))).toMatch(
        /permission denied|row-level security/,
      );
    }
  });
});

describe('a rotina de cada minuto', () => {
  it('só o papel do sistema roda as funções da rotina; o da aplicação não', async () => {
    for (const f of ['agendamentos_abrir', 'agendamentos_pedir', 'agendamentos_fechar']) {
      expect(
        await erroDoBanco(comoApp(gestor.id, (tx) => tx.execute(sql.raw(`select ${f}()`)))),
      ).toMatch(/permission denied/);
    }
  });

  it('abre a ocorrência que venceu uma vez só e já marca a seguinte; "uma vez" termina (sem próxima)', async () => {
    const id = await agendar(gestor.id);
    expect(await rodar('agendamentos_abrir')).toBe(0);
    await vencer(id);
    expect(await rodar('agendamentos_abrir')).toBe(1);
    expect(await rodar('agendamentos_abrir')).toBe(0);
    expect(
      await consulta(`select 1 from agendamento_ocorrencias where agendamento_id = $1`, [id]),
    ).toHaveLength(1);
    const [a] = await consulta<{ proxima_em: Date }>(
      `select proxima_em from agendamentos where id = $1`,
      [id],
    );
    expect(a!.proxima_em.getTime()).toBeGreaterThan(Date.now());

    const unica = await agendar(gestor.id, { repeticao: 'uma_vez', data: depoisDeAmanha() });
    await vencer(unica);
    await owner.pool.query(
      `update agendamentos set data_inicial = current_date - 1 where id = $1`,
      [unica],
    ); // the day has come
    expect(await rodar('agendamentos_abrir')).toBe(1);
    expect(
      (
        await consulta<{ proxima_em: Date | null; ativo: boolean }>(
          `select proxima_em, ativo from agendamentos where id = $1`,
          [unica],
        )
      )[0],
    ).toMatchObject({ proxima_em: null, ativo: true });
  });

  it('um agendamento pausado ou apagado não abre ocorrência', async () => {
    const pausado = await agendar(gestor.id);
    const apagado = await agendar(gestor.id);
    await vencer(pausado);
    await vencer(apagado);
    await comoApp(gestor.id, (tx) =>
      tx.execute(sql`select agendamento_pausar(${pausado}::uuid, false)`),
    );
    await comoApp(gestor.id, (tx) => tx.execute(sql`select agendamento_apagar(${apagado}::uuid)`));
    await vencer(pausado);
    await vencer(apagado);
    expect(await rodar('agendamentos_abrir')).toBe(0);
  });

  it('pede a ação nas máquinas online, em nome de quem criou, e deixa a máquina em andamento na fila de "uma por vez"', async () => {
    const m1 = await maquinaOnline();
    const m2 = await maquinaOnline();
    const id = await agendar(tecnico.id, { acao: 'medir_temperatura' });
    await vencer(id);
    await rodar('agendamentos_abrir');
    expect(await rodar('agendamentos_pedir')).toBe(2);
    const feitos = await execucoes(id);
    expect(feitos.map((e) => e.resultado)).toEqual(['pedida', 'pedida']);
    expect(feitos.map((e) => e.maquina_id).sort()).toEqual([m1.id, m2.id].sort());
    const acoes = await consulta<{
      id: string;
      maquina_id: string;
      acao: string;
      pedida_por_id: string;
    }>(`select id, maquina_id, acao, pedida_por_id from acoes_remotas`);
    expect(acoes).toHaveLength(2);
    for (const a of acoes)
      expect(a).toMatchObject({ acao: 'medir_temperatura', pedida_por_id: tecnico.id });
    expect(feitos.map((e) => e.acao_id).sort()).toEqual(acoes.map((a) => a.id).sort());
    // the history of the machine says who asked, as for an action asked on the screen
    expect(
      await consulta(
        `select 1 from eventos_maquina where tipo = 'acao_remota_pedida' and autor_id = $1`,
        [tecnico.id],
      ),
    ).toHaveLength(2);
  });

  it('cada máquina roda uma vez por ocorrência: pedir de novo não repete', async () => {
    await maquinaOnline();
    const id = await agendar(gestor.id);
    await vencer(id);
    await rodar('agendamentos_abrir');
    expect(await rodar('agendamentos_pedir')).toBe(1);
    expect(await rodar('agendamentos_pedir')).toBe(0);
    // even after the action is over, the same occurrence does not ask again
    await owner.pool.query(
      `update acoes_remotas set concluida_em = now(), resultado = 'concluida'`,
    );
    expect(await rodar('agendamentos_pedir')).toBe(0);
    expect(await execucoes(id)).toHaveLength(1);
  });

  it('no máximo 5 máquinas por minuto e por agendamento', async () => {
    for (let i = 0; i < 7; i++) await maquinaOnline();
    const id = await agendar(gestor.id);
    await vencer(id);
    await rodar('agendamentos_abrir');
    expect(await rodar('agendamentos_pedir')).toBe(5);
    expect(await rodar('agendamentos_pedir')).toBe(2);
    expect(await rodar('agendamentos_pedir')).toBe(0);
    expect(await execucoes(id)).toHaveLength(7);
  });

  it('a máquina desligada é tentada de novo quando aparece, dentro da janela', async () => {
    const dormindo = await maquinaOnline();
    await ficarOffline(dormindo.id);
    const id = await agendar(gestor.id);
    await vencer(id);
    await rodar('agendamentos_abrir');
    expect(await rodar('agendamentos_pedir')).toBe(0);
    expect(await execucoes(id)).toHaveLength(0);
    await ficarOnline(dormindo.id);
    expect(await rodar('agendamentos_pedir')).toBe(1);
    expect((await execucoes(id))[0]).toMatchObject({
      maquina_id: dormindo.id,
      resultado: 'pedida',
    });
  });

  it('uma máquina já ocupada com outra ação espera e roda quando ficar livre', async () => {
    const m = await maquinaOnline();
    const ocupante = await agendar(gestor.id, { acao: 'medir_temperatura' });
    await vencer(ocupante);
    await rodar('agendamentos_abrir');
    await rodar('agendamentos_pedir');
    const outroId = await agendar(gestor.id, { acao: 'gerar_nfo' });
    await vencer(outroId);
    await rodar('agendamentos_abrir');
    expect(await rodar('agendamentos_pedir')).toBe(0);
    expect(await execucoes(outroId)).toHaveLength(0);
    await owner.pool.query(
      `update acoes_remotas set concluida_em = now(), resultado = 'concluida' where maquina_id = $1`,
      [m.id],
    );
    expect(await rodar('agendamentos_pedir')).toBe(1);
  });

  it('as máquinas escolhidas são as únicas pedidas; as outras do cliente ficam de fora', async () => {
    const escolhida = await maquinaOnline();
    await maquinaOnline();
    const id = await agendar(gestor.id, { alvo: 'selecionadas', maquinas: [escolhida.id] });
    await vencer(id);
    await rodar('agendamentos_abrir');
    expect(await rodar('agendamentos_pedir')).toBe(1);
    expect((await execucoes(id)).map((e) => e.maquina_id)).toEqual([escolhida.id]);
  });

  it('nunca pede em máquina de outro cliente, desativada, pendente de aprovação ou com o agente legado', async () => {
    await maquinaOnline(outro);
    const desativada = await maquinaOnline();
    await owner.pool.query(`update maquinas set ativo = false where id = $1`, [desativada.id]);
    const pendente = await maquinaOnline();
    await owner.pool.query(`update maquinas set pendente_aprovacao = true where id = $1`, [
      pendente.id,
    ]);
    await maquinaOnline(cliente, 'windows-legado-amd64');
    const id = await agendar(gestor.id);
    await vencer(id);
    await rodar('agendamentos_abrir');
    expect(await rodar('agendamentos_pedir')).toBe(0);
    expect(await execucoes(id)).toHaveLength(0);
    expect(await consulta(`select 1 from acoes_remotas`)).toHaveLength(0);
  });

  it('uma recusa definitiva fica registrada com o motivo e não repete: ações desligadas, e quem criou perdeu a permissão', async () => {
    const m = await maquinaOnline();
    const id = await agendar(tecnico.id);
    await vencer(id);
    await rodar('agendamentos_abrir');
    await owner.pool.query(`update clientes set acoes_remotas_ativas = false where id = $1`, [
      cliente.id,
    ]);
    expect(await rodar('agendamentos_pedir')).toBe(1);
    expect(await execucoes(id)).toEqual([
      { maquina_id: m.id, resultado: 'recusada', motivo: 'acoes_desligadas', acao_id: null },
    ]);
    expect(await rodar('agendamentos_pedir')).toBe(0);

    await owner.pool.query(`update clientes set acoes_remotas_ativas = true where id = $1`, [
      cliente.id,
    ]);
    const m2 = await maquinaOnline();
    const id2 = await agendar(tecnico.id);
    await vencer(id2);
    await rodar('agendamentos_abrir');
    await owner.pool.query(`update usuarios set ativo = false where id = $1`, [tecnico.id]);
    expect(await rodar('agendamentos_pedir')).toBeGreaterThanOrEqual(1);
    const feitos = (await execucoes(id2)).filter((e) => e.maquina_id === m2.id);
    expect(feitos).toEqual([
      { maquina_id: m2.id, resultado: 'recusada', motivo: 'sem_permissao', acao_id: null },
    ]);
    expect(await consulta(`select 1 from acoes_remotas`)).toHaveLength(0);
  });

  it('um agendamento pausado deixa de pedir, mesmo com a ocorrência aberta', async () => {
    await maquinaOnline();
    const id = await agendar(gestor.id);
    await vencer(id);
    await rodar('agendamentos_abrir');
    await comoApp(gestor.id, (tx) =>
      tx.execute(sql`select agendamento_pausar(${id}::uuid, false)`),
    );
    expect(await rodar('agendamentos_pedir')).toBe(0);
  });

  it('o corte da janela: as máquinas que não rodaram viram "pulada", uma vez só, e a ocorrência fecha', async () => {
    const dormindo = await maquinaOnline();
    await ficarOffline(dormindo.id);
    const rodou = await maquinaOnline();
    const id = await agendar(gestor.id);
    await vencer(id);
    await rodar('agendamentos_abrir');
    await rodar('agendamentos_pedir');
    expect(await rodar('agendamentos_fechar')).toBe(0); // the window is still open
    await owner.pool.query(
      `update agendamento_ocorrencias set fecha_em = now() - interval '1 minute'`,
    );
    expect(await rodar('agendamentos_fechar')).toBe(1);
    expect(await rodar('agendamentos_fechar')).toBe(0);
    const feitos = await execucoes(id);
    expect(feitos).toHaveLength(2);
    expect(feitos.find((e) => e.maquina_id === rodou.id)?.resultado).toBe('pedida');
    expect(feitos.find((e) => e.maquina_id === dormindo.id)).toMatchObject({
      resultado: 'pulada',
      motivo: 'desligada',
      acao_id: null,
    });
    // after the window, a machine that shows up is not asked any more for that occurrence
    await ficarOnline(dormindo.id);
    expect(await rodar('agendamentos_pedir')).toBe(0);
    expect(await execucoes(id)).toHaveLength(2);
  });

  it('o histórico não se altera: nem a aplicação nem o sistema fazem UPDATE ou DELETE', async () => {
    await maquinaOnline();
    const id = await agendar(gestor.id);
    await vencer(id);
    await rodar('agendamentos_abrir');
    await rodar('agendamentos_pedir');
    for (const tabela of [
      'agendamento_ocorrencias',
      'agendamento_execucoes',
      'agendamento_fechamentos',
    ]) {
      for (const comando of [`update ${tabela} set criado_em = now()`, `delete from ${tabela}`]) {
        expect(await erroDoBanco(sistema.db.execute(sql.raw(comando)))).toMatch(
          /permission denied/,
        );
        expect(await erroDoBanco(comoApp(gestor.id, (tx) => tx.execute(sql.raw(comando))))).toMatch(
          /permission denied/,
        );
      }
    }
  });

  it('a equipe lê as ocorrências e os resultados do cliente que enxerga, e só dele', async () => {
    const m = await maquinaOnline();
    const id = await agendar(tecnico.id);
    await vencer(id);
    await rodar('agendamentos_abrir');
    await rodar('agendamentos_pedir');
    const dele = await comoApp(tecnico.id, (tx) =>
      tx.execute<{ maquina_id: string }>(sql`select maquina_id from agendamento_execucoes`),
    );
    expect(dele.rows.map((r) => r.maquina_id)).toEqual([m.id]);
    const estranho = await criarUsuario({ perfis: ['tecnico'], carteira: [outro.id] });
    expect(
      (await comoApp(estranho.id, (tx) => tx.execute(sql`select 1 from agendamento_execucoes`)))
        .rows,
    ).toHaveLength(0);
    expect(
      (await comoApp(estranho.id, (tx) => tx.execute(sql`select 1 from agendamento_ocorrencias`)))
        .rows,
    ).toHaveLength(0);
    const portal = await criarUsuario({ perfis: ['cliente'], clientes: [cliente.id] });
    expect(
      (await comoApp(portal.id, (tx) => tx.execute(sql`select 1 from agendamento_execucoes`))).rows,
    ).toHaveLength(0);
  });
});
