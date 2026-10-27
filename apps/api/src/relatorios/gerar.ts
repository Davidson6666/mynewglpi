// Stage 6 (docs/etapa-6.md "Relatórios"): the four reports, as tables. Everything runs inside the user's own transaction, so row level
// security decides which customers the numbers cover. What is NEVER selected here: ticket descriptions and comments, internal notes,
// AnyDesk ids, remote sessions, and any datum of a customer the person cannot see. The report of a customer is the one a customer
// could be shown, so it carries no technician name.
import {
  ROTULO_STATUS,
  ROTULO_URGENCIA,
  URGENCIAS,
  formatarMinutos,
  limitesDoPeriodo,
  type CelulaDoRelatorio,
  type RelatorioGerado,
  type SecaoDoRelatorio,
  type StatusChamado,
  type Urgencia,
} from '@glpi/shared';
import { sql } from 'drizzle-orm';
import type { Tx } from '../db/cliente.js';
import { carregarCalendario } from '../chamados/sla.js';
import { media, minutosDeResolucaoPorChamado } from './tempo.js';

type Linha = Record<string, CelulaDoRelatorio>;

const FORMATO = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** "27/10/2026 14:05" in Brasília time. */
export function dataHoraBr(d: Date | string | null): string | null {
  if (!d) return null;
  return FORMATO.format(new Date(d)).replace(',', '');
}

const agora = () => new Date().toISOString();
const codigo = (c: { codigo_cliente: string; numero: number }) => `${c.codigo_cliente}-${c.numero}`;
const percentual = (ok: number, ruim: number): number | null =>
  ok + ruim === 0 ? null : Math.round((ok / (ok + ruim)) * 1000) / 10;

export interface Periodo {
  de: string;
  ate: string;
}

// ---------- Monthly report of a customer (what the customer could be shown) ----------
export async function relatorioMensalDoCliente(
  tx: Tx,
  cliente: { id: string; razaoSocial: string },
  per: Periodo,
  recomendacoes: string | undefined,
): Promise<RelatorioGerado> {
  const { inicio, fimExclusivo } = limitesDoPeriodo(per.de, per.ate);
  const abertos = await tx.execute<{
    id: string;
    codigo_cliente: string;
    numero: number;
    titulo: string;
    urgencia: Urgencia;
    urgencia_declarada: Urgencia;
    status: StatusChamado;
    maquina: string | null;
    maquina_id: string | null;
    aberto_em: Date;
    resolvido_em: Date | null;
    reaberturas: number;
  }>(sql`
    select c.id, cl.codigo_cliente, c.numero, c.titulo, coalesce(c.urgencia_confirmada, c.urgencia_declarada) as urgencia,
           c.urgencia_declarada, c.status, m.nome as maquina, c.maquina_id, c.aberto_em, c.resolvido_em, c.reaberturas
    from chamados c
    join clientes cl on cl.id = c.cliente_id
    left join maquinas m on m.id = c.maquina_id
    where c.cliente_id = ${cliente.id} and c.aberto_em >= ${inicio} and c.aberto_em < ${fimExclusivo}
    order by c.aberto_em
    limit 1000`);
  const resolvidos = await tx.execute<{ id: string; aberto_em: Date; resolvido_em: Date }>(sql`
    select c.id, c.aberto_em, c.resolvido_em from chamados c
    where c.cliente_id = ${cliente.id} and c.resolvido_em >= ${inicio} and c.resolvido_em < ${fimExclusivo}`);
  const cal = await carregarCalendario(tx);
  const minutos = await minutosDeResolucaoPorChamado(
    tx,
    resolvidos.rows.map((r) => ({ id: r.id, abertoEm: r.aberto_em, resolvidoEm: r.resolvido_em })),
    cal,
  );
  const tempoMedio = media([...minutos.values()]);
  const declaradas = Object.fromEntries(URGENCIAS.map((u) => [u, 0])) as Record<Urgencia, number>;
  for (const c of abertos.rows) declaradas[c.urgencia_declarada] += 1;

  const resumo: Linha[] = [
    { indicador: 'Chamados abertos no período', valor: abertos.rows.length },
    { indicador: 'Chamados resolvidos no período', valor: resolvidos.rows.length },
    {
      indicador: 'Tempo médio de resolução (horário de expediente)',
      valor: tempoMedio === null ? null : formatarMinutos(tempoMedio),
    },
    {
      indicador: 'Máquinas com atendimento',
      valor: new Set(abertos.rows.map((c) => c.maquina_id).filter(Boolean)).size,
    },
    {
      indicador: 'Chamados que foram reabertos',
      valor: abertos.rows.filter((c) => c.reaberturas > 0).length,
    },
    ...URGENCIAS.map((u) => ({
      indicador: `Urgência declarada: ${ROTULO_URGENCIA[u]}`,
      valor: declaradas[u],
    })),
  ];
  const secoes: SecaoDoRelatorio[] = [
    {
      titulo: 'Resumo do mês',
      colunas: [
        { chave: 'indicador', rotulo: 'Indicador' },
        { chave: 'valor', rotulo: 'Valor' },
      ],
      linhas: resumo,
    },
    {
      titulo: 'Chamados do período',
      colunas: [
        { chave: 'numero', rotulo: 'Chamado' },
        { chave: 'titulo', rotulo: 'Título' },
        { chave: 'urgencia', rotulo: 'Urgência' },
        { chave: 'status', rotulo: 'Situação' },
        { chave: 'maquina', rotulo: 'Máquina' },
        { chave: 'abertoEm', rotulo: 'Aberto em' },
        { chave: 'resolvidoEm', rotulo: 'Resolvido em' },
      ],
      linhas: abertos.rows.map((c) => ({
        numero: codigo(c),
        titulo: c.titulo,
        urgencia: ROTULO_URGENCIA[c.urgencia],
        status: ROTULO_STATUS[c.status],
        maquina: c.maquina,
        abertoEm: dataHoraBr(c.aberto_em),
        resolvidoEm: dataHoraBr(c.resolvido_em),
      })),
    },
  ];
  if (recomendacoes) {
    secoes.push({
      titulo: 'Recomendações da equipe',
      colunas: [{ chave: 'texto', rotulo: 'Recomendação' }],
      linhas: recomendacoes
        .split('\n')
        .map((t) => t.trim())
        .filter(Boolean)
        .map((texto) => ({ texto })),
    });
  }
  return {
    tipo: 'mensal_cliente',
    titulo: 'Relatório de atendimento',
    periodo: per,
    cliente: cliente.razaoSocial,
    geradoEm: agora(),
    secoes,
    nota: null,
  };
}

// ---------- Productivity per technician ----------
export async function relatorioDeTecnicos(
  tx: Tx,
  per: Periodo,
  quem: { id: string; veTodos: boolean },
  clienteId?: string,
): Promise<RelatorioGerado> {
  const { inicio, fimExclusivo } = limitesDoPeriodo(per.de, per.ate);
  const r = await tx.execute<{
    id: string;
    aberto_em: Date;
    resolvido_em: Date;
    reaberturas: number;
    tecnico_id: string;
    tecnico: string;
  }>(sql`
    select c.id, c.aberto_em, c.resolvido_em, c.reaberturas, u.id as tecnico_id, u.nome as tecnico
    from chamados c join usuarios u on u.id = c.responsavel_id
    where c.resolvido_em >= ${inicio} and c.resolvido_em < ${fimExclusivo}
      ${quem.veTodos ? sql`` : sql`and c.responsavel_id = ${quem.id}`}
      ${clienteId ? sql`and c.cliente_id = ${clienteId}` : sql``}`);
  const cal = await carregarCalendario(tx);
  const minutos = await minutosDeResolucaoPorChamado(
    tx,
    r.rows.map((x) => ({ id: x.id, abertoEm: x.aberto_em, resolvidoEm: x.resolvido_em })),
    cal,
  );
  const porTecnico = new Map<
    string,
    { nome: string; resolvidos: number; reabertos: number; tempos: number[] }
  >();
  for (const x of r.rows) {
    const t = porTecnico.get(x.tecnico_id) ?? {
      nome: x.tecnico,
      resolvidos: 0,
      reabertos: 0,
      tempos: [],
    };
    t.resolvidos += 1;
    if (x.reaberturas > 0) t.reabertos += 1;
    // A reopened ticket stays out of the average time: it would punish who took the hard problem (docs/etapa-6.md, D11).
    else t.tempos.push(minutos.get(x.id) ?? 0);
    porTecnico.set(x.tecnico_id, t);
  }
  const linhas: Linha[] = [...porTecnico.values()]
    .sort((a, b) => b.resolvidos - a.resolvidos || a.nome.localeCompare(b.nome, 'pt-BR'))
    .map((t) => {
      const m = media(t.tempos);
      return {
        tecnico: t.nome,
        resolvidos: t.resolvidos,
        tempoMedioMin: m,
        tempoMedio: m === null ? null : formatarMinutos(m),
        reabertos: t.reabertos,
        percentualReabertos: Math.round((t.reabertos / t.resolvidos) * 1000) / 10,
      };
    });
  return {
    tipo: 'tecnicos',
    titulo: 'Produtividade por técnico',
    periodo: per,
    cliente: null,
    geradoEm: agora(),
    secoes: [
      {
        titulo: quem.veTodos ? 'Técnicos' : 'Os seus números',
        colunas: [
          { chave: 'tecnico', rotulo: 'Técnico' },
          { chave: 'resolvidos', rotulo: 'Chamados resolvidos' },
          { chave: 'tempoMedioMin', rotulo: 'Tempo médio (minutos de expediente)' },
          { chave: 'tempoMedio', rotulo: 'Tempo médio' },
          { chave: 'reabertos', rotulo: 'Reabertos depois' },
          { chave: 'percentualReabertos', rotulo: '% reabertos' },
        ],
        linhas,
      },
    ],
    nota:
      (quem.veTodos ? '' : 'Somente os seus números. ') +
      'O tempo médio é em horário de expediente, sem o tempo em pausa, e não conta os chamados reabertos (eles aparecem à parte). A avaliação do cliente ainda não existe.',
  };
}

// ---------- SLA fulfilment ----------
export async function relatorioDeSla(
  tx: Tx,
  per: Periodo,
  clienteId?: string,
): Promise<RelatorioGerado> {
  const { inicio, fimExclusivo } = limitesDoPeriodo(per.de, per.ate);
  const base = sql`
    with base as (
      select c.cliente_id, coalesce(c.urgencia_confirmada, c.urgencia_declarada) as urgencia,
        case
          when c.primeiro_atendimento_em is not null then c.primeiro_atendimento_em <= c.prazo_primeiro_atendimento
          when c.prazo_primeiro_atendimento < now() then false
        end as pa_ok,
        case
          when c.resolvido_em is not null then (c.prazo_resolucao is null or c.resolvido_em <= c.prazo_resolucao)
          when c.status not in ('resolvido', 'fechado') and c.prazo_resolucao < now() then false
        end as res_ok
      from chamados c
      where c.aberto_em >= ${inicio} and c.aberto_em < ${fimExclusivo}
        ${clienteId ? sql`and c.cliente_id = ${clienteId}` : sql``}
    )`;
  const contagens = (grupo: string) => sql`
    count(*) filter (where pa_ok) as pa_ok, count(*) filter (where pa_ok = false) as pa_ruim,
    count(*) filter (where res_ok) as res_ok, count(*) filter (where res_ok = false) as res_ruim, ${sql.raw(grupo)} as grupo`;
  type Resultado = {
    grupo: string;
    pa_ok: string;
    pa_ruim: string;
    res_ok: string;
    res_ruim: string;
  };
  const porUrgencia = await tx.execute<Resultado>(
    sql`${base} select ${contagens('urgencia::text')} from base group by urgencia`,
  );
  const porCliente = await tx.execute<Resultado>(sql`${base}
    select ${contagens('cl.razao_social')} from base join clientes cl on cl.id = base.cliente_id
    group by cl.razao_social order by cl.razao_social`);
  const colunas = [
    { chave: 'grupo', rotulo: '' },
    { chave: 'paCumpridos', rotulo: '1º atendimento: no prazo' },
    { chave: 'paEstourados', rotulo: '1º atendimento: estourado' },
    { chave: 'paPercentual', rotulo: '1º atendimento: % cumprido' },
    { chave: 'resCumpridos', rotulo: 'Resolução: no prazo' },
    { chave: 'resEstourados', rotulo: 'Resolução: estourada' },
    { chave: 'resPercentual', rotulo: 'Resolução: % cumprida' },
  ];
  const linha = (rotulo: string, l: Resultado): Linha => ({
    grupo: rotulo,
    paCumpridos: Number(l.pa_ok),
    paEstourados: Number(l.pa_ruim),
    paPercentual: percentual(Number(l.pa_ok), Number(l.pa_ruim)),
    resCumpridos: Number(l.res_ok),
    resEstourados: Number(l.res_ruim),
    resPercentual: percentual(Number(l.res_ok), Number(l.res_ruim)),
  });
  const ordem = new Map(URGENCIAS.map((u, i) => [u as string, i]));
  return {
    tipo: 'sla',
    titulo: 'Cumprimento do SLA',
    periodo: per,
    cliente: null,
    geradoEm: agora(),
    secoes: [
      {
        titulo: 'Por urgência',
        colunas: colunas.map((c) => (c.chave === 'grupo' ? { ...c, rotulo: 'Urgência' } : c)),
        linhas: [...porUrgencia.rows]
          .sort((a, b) => (ordem.get(a.grupo) ?? 9) - (ordem.get(b.grupo) ?? 9))
          .map((l) => linha(ROTULO_URGENCIA[l.grupo as Urgencia] ?? l.grupo, l)),
      },
      {
        titulo: 'Por cliente',
        colunas: colunas.map((c) => (c.chave === 'grupo' ? { ...c, rotulo: 'Cliente' } : c)),
        linhas: porCliente.rows.map((l) => linha(l.grupo, l)),
      },
    ],
    nota: 'Conta os chamados abertos no período. Um chamado que ainda está dentro do prazo não entra na porcentagem.',
  };
}

// ---------- Reopenings ----------
export async function relatorioDeReaberturas(
  tx: Tx,
  per: Periodo,
  clienteId?: string,
): Promise<RelatorioGerado> {
  const { inicio, fimExclusivo } = limitesDoPeriodo(per.de, per.ate);
  const r = await tx.execute<{
    codigo_cliente: string;
    numero: number;
    cliente: string;
    titulo: string;
    tecnico: string | null;
    em: Date;
    forma: string;
    motivo: string | null;
  }>(sql`
    select cl.codigo_cliente, c.numero, cl.razao_social as cliente, c.titulo, u.nome as tecnico, e.criado_em as em, e.tipo::text as forma,
           e.dados ->> 'motivo' as motivo
    from chamado_eventos e
    join chamados c on c.id = e.chamado_id
    join clientes cl on cl.id = e.cliente_id
    left join usuarios u on u.id = c.responsavel_id
    where e.tipo in ('reaberto', 'reaberto_como_novo') and e.criado_em >= ${inicio} and e.criado_em < ${fimExclusivo}
      ${clienteId ? sql`and e.cliente_id = ${clienteId}` : sql``}
    order by e.criado_em
    limit 1000`);
  const contar = (chave: (l: (typeof r.rows)[number]) => string | null) => {
    const m = new Map<string, number>();
    for (const l of r.rows)
      m.set(chave(l) ?? 'Sem responsável', (m.get(chave(l) ?? 'Sem responsável') ?? 0) + 1);
    return [...m.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR'))
      .map(([nome, total]) => ({ nome, total }));
  };
  return {
    tipo: 'reaberturas',
    titulo: 'Reaberturas',
    periodo: per,
    cliente: null,
    geradoEm: agora(),
    secoes: [
      {
        titulo: 'Por cliente',
        colunas: [
          { chave: 'nome', rotulo: 'Cliente' },
          { chave: 'total', rotulo: 'Reaberturas' },
        ],
        linhas: contar((l) => l.cliente),
      },
      {
        titulo: 'Por técnico responsável',
        colunas: [
          { chave: 'nome', rotulo: 'Técnico' },
          { chave: 'total', rotulo: 'Reaberturas' },
        ],
        linhas: contar((l) => l.tecnico),
      },
      {
        titulo: 'Chamados reabertos',
        colunas: [
          { chave: 'numero', rotulo: 'Chamado' },
          { chave: 'cliente', rotulo: 'Cliente' },
          { chave: 'titulo', rotulo: 'Título' },
          { chave: 'tecnico', rotulo: 'Técnico' },
          { chave: 'em', rotulo: 'Reaberto em' },
          { chave: 'forma', rotulo: 'Como' },
          { chave: 'motivo', rotulo: 'Motivo informado' },
        ],
        linhas: r.rows.map((l) => ({
          numero: codigo(l),
          cliente: l.cliente,
          titulo: l.titulo,
          tecnico: l.tecnico,
          em: dataHoraBr(l.em),
          forma: l.forma === 'reaberto' ? 'No mesmo chamado' : 'Como chamado novo',
          motivo: l.motivo,
        })),
      },
    ],
    nota: 'Conta as reaberturas que aconteceram no período, no mesmo chamado ou como chamado novo.',
  };
}
