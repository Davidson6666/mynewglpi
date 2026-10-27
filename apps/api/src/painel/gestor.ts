// Stage 6 (docs/etapa-6.md "Painel do gestor"): the manager dashboard. Everything is counted on the server, inside the user's own
// transaction, so row level security decides which customers the numbers cover (a manager sees them all). Only people with
// "ver_relatorios" reach it. The ticket text, comments and technical data of a machine are never read here.
import {
  destacarPorCriticos,
  minutosDeResolucao,
  type ArtigosParaRevisar,
  type AtividadeRecente,
  type CargaDoTecnico,
  type ChamadoEmPausa,
  type EquipamentosNaLoja,
  type IndicadoresDoPainel,
  type LinhaDaFilaGeral,
  type PainelDoGestor,
  type SaudeDoCliente,
  type StatusChamado,
  type TipoEventoChamado,
  type Urgencia,
} from '@glpi/shared';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { exigir } from '../autorizacao.js';
import type { Tx } from '../db/cliente.js';
import { carregarCalendario } from '../chamados/sla.js';

/** The SQL that says "this ticket is late": first attendance not done past its deadline, or the (running) resolution clock past its deadline. */
// coalesce: a paused ticket has no resolution deadline (null), and a null must never sort above "true" in ORDER BY ... DESC.
const ATRASADO = sql`coalesce(((c.primeiro_atendimento_em is null and c.prazo_primeiro_atendimento < now()) or c.prazo_resolucao < now()), false)`;
const NAO_ENCERRADO = sql`c.status not in ('resolvido', 'fechado')`;
const URGENCIA_EFETIVA = sql`coalesce(c.urgencia_confirmada, c.urgencia_declarada)`;
/** Start of the current month and of the current week (Monday), at midnight in Brasília. */
const INICIO_DO_MES = sql`(date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo')`;
const INICIO_DA_SEMANA = sql`(date_trunc('week', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo')`;

const iso = (v: unknown) => new Date(v as string | Date).toISOString();

async function indicadores(tx: Tx): Promise<IndicadoresDoPainel> {
  const r = await tx.execute<{
    abertos: string;
    sem_responsavel: string;
    atrasados: string;
    resolvidos_mes: string;
  }>(sql`
    select
      count(*) filter (where c.status <> 'fechado') as abertos,
      count(*) filter (where ${NAO_ENCERRADO} and c.responsavel_id is null) as sem_responsavel,
      count(*) filter (where ${NAO_ENCERRADO} and ${ATRASADO}) as atrasados,
      count(*) filter (where c.resolvido_em >= ${INICIO_DO_MES}) as resolvidos_mes
    from chamados c`);
  const l = r.rows[0];
  return {
    abertos: Number(l?.abertos ?? 0),
    semResponsavel: Number(l?.sem_responsavel ?? 0),
    atrasados: Number(l?.atrasados ?? 0),
    resolvidosNoMes: Number(l?.resolvidos_mes ?? 0),
  };
}

/** The general queue by risk: a critical ticket nobody took first, then the late ones, then by urgency and age. */
async function filaGeral(tx: Tx): Promise<LinhaDaFilaGeral[]> {
  const r = await tx.execute<{
    id: string;
    numero: number;
    codigo_cliente: string;
    cliente: string;
    titulo: string;
    urgencia: Urgencia;
    status: StatusChamado;
    responsavel: string | null;
    aberto_em: Date;
    minutos_sem_atendimento: string | null;
    atrasado: boolean;
  }>(sql`
    select c.id, c.numero, cl.codigo_cliente, cl.razao_social as cliente, c.titulo, ${URGENCIA_EFETIVA} as urgencia, c.status,
           u.nome as responsavel, c.aberto_em,
           case when c.primeiro_atendimento_em is null then floor(extract(epoch from (now() - c.aberto_em)) / 60) end as minutos_sem_atendimento,
           ${ATRASADO} as atrasado
    from chamados c
    join clientes cl on cl.id = c.cliente_id
    left join usuarios u on u.id = c.responsavel_id
    where ${NAO_ENCERRADO}
    order by (${URGENCIA_EFETIVA} = 'critica' and c.responsavel_id is null) desc,
             ${ATRASADO} desc,
             case ${URGENCIA_EFETIVA} when 'critica' then 0 when 'alta' then 1 when 'media' then 2 else 3 end,
             c.aberto_em
    limit 30`);
  return r.rows.map((l) => ({
    id: l.id,
    numero: l.numero,
    codigoCliente: l.codigo_cliente,
    cliente: l.cliente,
    titulo: l.titulo,
    urgencia: l.urgencia,
    status: l.status,
    responsavel: l.responsavel,
    abertoEm: iso(l.aberto_em),
    minutosSemAtendimento:
      l.minutos_sem_atendimento === null ? null : Number(l.minutos_sem_atendimento),
    atrasado: l.atrasado === true,
  }));
}

/** Per technician: open and late tickets they are responsible for and what they resolved this week. */
async function cargaPorTecnico(tx: Tx): Promise<CargaDoTecnico[]> {
  const r = await tx.execute<{
    id: string;
    nome: string;
    abertos: string;
    atrasados: string;
    resolvidos_semana: string;
  }>(sql`
    select u.id, u.nome,
           count(c.id) filter (where ${NAO_ENCERRADO}) as abertos,
           count(c.id) filter (where ${NAO_ENCERRADO} and ${ATRASADO}) as atrasados,
           count(c.id) filter (where c.resolvido_em >= ${INICIO_DA_SEMANA}) as resolvidos_semana
    from usuarios u
    left join chamados c on c.responsavel_id = u.id
    where u.tipo = 'equipe' and u.ativo
      and (
        exists (select 1 from usuario_perfis up join perfis p on p.id = up.perfil_id
                where up.usuario_id = u.id and p.codigo in ('tecnico', 'tecnico_amplo'))
        or exists (select 1 from chamados x where x.responsavel_id = u.id and x.status not in ('resolvido', 'fechado'))
      )
    group by u.id, u.nome
    order by abertos desc, u.nome`);
  return r.rows.map((l) => ({
    id: l.id,
    nome: l.nome,
    abertos: Number(l.abertos),
    atrasados: Number(l.atrasados),
    resolvidosNaSemana: Number(l.resolvidos_semana),
  }));
}

/** Per customer, this month: volume, average resolution time in business hours (pauses left out), reopenings and declared urgencies. */
async function saudePorCliente(tx: Tx): Promise<SaudeDoCliente[]> {
  const porCliente = await tx.execute<{
    cliente_id: string;
    codigo_cliente: string;
    cliente: string;
    total: string;
    reabertos: string;
    critica: string;
    alta: string;
    media: string;
    baixa: string;
  }>(sql`
    select cl.id as cliente_id, cl.codigo_cliente, cl.razao_social as cliente,
           count(*) as total,
           count(*) filter (where c.reaberturas > 0) as reabertos,
           count(*) filter (where c.urgencia_declarada = 'critica') as critica,
           count(*) filter (where c.urgencia_declarada = 'alta') as alta,
           count(*) filter (where c.urgencia_declarada = 'media') as media,
           count(*) filter (where c.urgencia_declarada = 'baixa') as baixa
    from chamados c join clientes cl on cl.id = c.cliente_id
    where c.aberto_em >= ${INICIO_DO_MES}
    group by cl.id, cl.codigo_cliente, cl.razao_social`);
  if (porCliente.rows.length === 0) return [];

  // Resolution time: needs the business calendar and the pauses of each ticket resolved this month.
  const cal = await carregarCalendario(tx);
  const resolvidos = await tx.execute<{
    id: string;
    cliente_id: string;
    aberto_em: Date;
    resolvido_em: Date;
  }>(sql`
    select c.id, c.cliente_id, c.aberto_em, c.resolvido_em
    from chamados c
    where c.resolvido_em >= ${INICIO_DO_MES}`);
  const ids = resolvidos.rows.map((x) => x.id);
  const pausasPorChamado = new Map<string, { inicio: Date; fim: Date | null }[]>();
  if (ids.length > 0) {
    const ps = await tx.execute<{ chamado_id: string; inicio: Date; fim: Date | null }>(sql`
      select p.chamado_id, p.inicio, p.fim from pausas p
      where p.chamado_id in (select c.id from chamados c where c.resolvido_em >= ${INICIO_DO_MES})`);
    for (const p of ps.rows) {
      const lista = pausasPorChamado.get(p.chamado_id) ?? [];
      lista.push({ inicio: new Date(p.inicio), fim: p.fim ? new Date(p.fim) : null });
      pausasPorChamado.set(p.chamado_id, lista);
    }
  }
  const minutos = new Map<string, number[]>();
  for (const x of resolvidos.rows) {
    const lista = minutos.get(x.cliente_id) ?? [];
    lista.push(
      minutosDeResolucao(
        new Date(x.aberto_em),
        new Date(x.resolvido_em),
        pausasPorChamado.get(x.id) ?? [],
        cal,
      ),
    );
    minutos.set(x.cliente_id, lista);
  }

  return porCliente.rows
    .map((l): SaudeDoCliente => {
      const m = minutos.get(l.cliente_id) ?? [];
      const total = Number(l.total);
      const criticos = Number(l.critica);
      return {
        clienteId: l.cliente_id,
        codigoCliente: l.codigo_cliente,
        cliente: l.cliente,
        chamadosNoMes: total,
        resolvidosNoMes: m.length,
        minutosMediosDeResolucao: m.length
          ? Math.round(m.reduce((a, b) => a + b, 0) / m.length)
          : null,
        reabertos: Number(l.reabertos),
        urgenciasDeclaradas: {
          critica: criticos,
          alta: Number(l.alta),
          media: Number(l.media),
          baixa: Number(l.baixa),
        },
        destaqueCriticos: destacarPorCriticos(total, criticos),
      };
    })
    .sort(
      (a, b) => b.chamadosNoMes - a.chamadosNoMes || a.cliente.localeCompare(b.cliente, 'pt-BR'),
    );
}

/** Tickets waiting on someone (customer, part, visit) and for how long; past the limit they carry an alert. */
async function pausas(tx: Tx, alertaHoras: number): Promise<ChamadoEmPausa[]> {
  const r = await tx.execute<{
    id: string;
    numero: number;
    codigo_cliente: string;
    cliente: string;
    titulo: string;
    status: StatusChamado;
    minutos_parado: string;
  }>(sql`
    select c.id, c.numero, cl.codigo_cliente, cl.razao_social as cliente, c.titulo, c.status,
           floor(extract(epoch from (now() - p.inicio)) / 60) as minutos_parado
    from chamados c
    join clientes cl on cl.id = c.cliente_id
    join pausas p on p.chamado_id = c.id and p.fim is null
    where c.status in ('aguardando_cliente', 'aguardando_peca', 'visita_agendada')
    order by p.inicio
    limit 50`);
  return r.rows.map((l) => {
    const minutosParado = Number(l.minutos_parado);
    return {
      id: l.id,
      numero: l.numero,
      codigoCliente: l.codigo_cliente,
      cliente: l.cliente,
      titulo: l.titulo,
      status: l.status,
      minutosParado,
      acimaDoPrazo: minutosParado >= alertaHoras * 60,
    };
  });
}

/** The last hour of the system: what happened, to which ticket and by whom. Never a comment, a description or any value. */
async function atividadeRecente(tx: Tx): Promise<AtividadeRecente[]> {
  const r = await tx.execute<{
    tipo: TipoEventoChamado;
    criado_em: Date;
    numero: number;
    codigo_cliente: string;
    autor: string | null;
  }>(sql`
    select e.tipo, e.criado_em, c.numero, cl.codigo_cliente, u.nome as autor
    from chamado_eventos e
    join chamados c on c.id = e.chamado_id
    join clientes cl on cl.id = e.cliente_id
    left join usuarios u on u.id = e.autor_id and u.tipo = 'equipe'
    where e.criado_em > now() - interval '1 hour'
    order by e.criado_em desc
    limit 30`);
  return r.rows.map((l) => ({
    tipo: l.tipo,
    em: iso(l.criado_em),
    numero: l.numero,
    codigoCliente: l.codigo_cliente,
    autor: l.autor,
  }));
}

/** Customer equipment in the store's hands: came in, has not gone out. The oldest first. */
async function equipamentosNaLoja(tx: Tx): Promise<EquipamentosNaLoja> {
  const total = await tx.execute<{ n: string }>(
    sql`select count(*) as n from equipamentos_emprestimo e where e.saida_em is null`,
  );
  const r = await tx.execute<{
    id: string;
    descricao: string;
    cliente: string;
    chamado_id: string;
    codigo_cliente: string;
    numero: number;
    entrada_em: Date;
    minutos: string;
  }>(sql`
    select e.id, e.descricao, cl.razao_social as cliente, e.chamado_id, cl.codigo_cliente, c.numero, e.entrada_em,
           floor(extract(epoch from (now() - e.entrada_em)) / 60) as minutos
    from equipamentos_emprestimo e
    join clientes cl on cl.id = e.cliente_id
    join chamados c on c.id = e.chamado_id
    where e.saida_em is null
    order by e.entrada_em
    limit 10`);
  return {
    total: Number(total.rows[0]?.n ?? 0),
    itens: r.rows.map((l) => ({
      id: l.id,
      descricao: l.descricao,
      cliente: l.cliente,
      chamadoId: l.chamado_id,
      chamadoNumero: `${l.codigo_cliente}-${l.numero}`,
      entradaEm: iso(l.entrada_em),
      minutosNaLoja: Number(l.minutos),
    })),
  };
}

/** Articles whose last review (or creation) is older than six months, oldest first. */
async function artigosParaRevisar(tx: Tx): Promise<ArtigosParaRevisar> {
  const filtro = sql`not a.arquivado and coalesce(a.revisado_em, a.criado_em) < now() - interval '6 months'`;
  const total = await tx.execute<{ n: string }>(
    sql`select count(*) as n from artigos a where ${filtro}`,
  );
  const r = await tx.execute<{ id: string; titulo: string; responsavel: string; ultima: Date }>(sql`
    select a.id, a.titulo, u.nome as responsavel, coalesce(a.revisado_em, a.criado_em) as ultima
    from artigos a join usuarios u on u.id = a.responsavel_id
    where ${filtro}
    order by ultima
    limit 5`);
  return {
    total: Number(total.rows[0]?.n ?? 0),
    itens: r.rows.map((l) => ({
      id: l.id,
      titulo: l.titulo,
      responsavel: l.responsavel,
      ultimaRevisaoEm: iso(l.ultima),
    })),
  };
}

export function rotasPainelDoGestor(app: FastifyInstance): void {
  app.get('/api/painel/gestor', { config: exigir('ver_relatorios') }, async (req) => {
    const alertaHoras = app.deps.config.PAUSA_ALERTA_HORAS;
    return req.comoUsuario(async (tx): Promise<PainelDoGestor> => {
      return {
        geradoEm: new Date().toISOString(),
        indicadores: await indicadores(tx),
        filaGeral: await filaGeral(tx),
        cargaPorTecnico: await cargaPorTecnico(tx),
        saudePorCliente: await saudePorCliente(tx),
        pausas: await pausas(tx, alertaHoras),
        atividadeRecente: await atividadeRecente(tx),
        artigosParaRevisar: await artigosParaRevisar(tx),
        equipamentosNaLoja: await equipamentosNaLoja(tx),
        pausaAlertaHoras: alertaHoras,
      };
    });
  });
}
