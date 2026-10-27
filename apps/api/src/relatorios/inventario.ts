import {
  ROTULO_ESTADO_AGENTE,
  estadoDoAgente,
  type CelulaDoRelatorio,
  type Inventario,
  type RelatorioGerado,
} from '@glpi/shared';
import { sql } from 'drizzle-orm';
import type { Tx } from '../db/cliente.js';
import { dataHoraBr } from './gerar.js';

// Machine inventory of a customer (stage 6): one row per machine with the technical data the agent collected (processor, memory, disks,
// video, system, antivirus) next to the register. It runs inside the user's own transaction, so row level security decides which
// customers it can cover. What is NEVER selected: the AnyDesk ID, the list of programs, the services and the MAC address (those stay
// behind "Ver inventário" and "Mostrar ID", which are audited). A machine without a valid agent shows only its register data.

type Linha = Record<string, CelulaDoRelatorio>;

const GB = 1024 ** 3;
const TB = 1000 ** 4;
const decimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

/** Memory is counted in binary units, as the system shows it: 17179869184 bytes is "16 GB". */
export function tamanhoDaMemoria(bytes: number): string {
  return `${decimal.format(Math.round((bytes / GB) * 10) / 10)} GB`;
}

/** A disk is counted the way it is sold: 512110190592 bytes is "512 GB", and 2000398934016 is "2 TB". */
export function tamanhoDoDisco(bytes: number): string {
  if (bytes >= TB) return `${decimal.format(Math.round((bytes / TB) * 10) / 10)} TB`;
  return `${decimal.format(Math.round(bytes / 1e9))} GB`;
}

const ESTADO_CURTO = {
  protegido: 'protegido',
  atencao: 'ATENÇÃO',
  nao_monitorado: 'nenhum monitorado',
  desconhecido: 'não verificado',
} as const;

const juntar = (partes: (string | null | undefined)[], separador = ' '): string | null => {
  const ok = partes.filter((p): p is string => Boolean(p && p.trim()));
  return ok.length ? ok.join(separador) : null;
};

export function processadorEmTexto(h: Inventario['hardware'] | undefined): string | null {
  const p = h?.processador;
  if (!p?.modelo) return null;
  const detalhes = juntar(
    [p.nucleos ? `${p.nucleos} núcleos` : null, h?.threads ? `${h.threads} threads` : null],
    ', ',
  );
  return detalhes ? `${p.modelo} (${detalhes})` : p.modelo;
}

export function memoriaEmTexto(h: Inventario['hardware'] | undefined): string | null {
  if (!h || h.memoriaTotalBytes === null) return null;
  const total = tamanhoDaMemoria(h.memoriaTotalBytes);
  const pentes = h.memoriaModulos ?? [];
  if (pentes.length === 0) return total;
  const tipo = pentes.find((m) => m.tipo)?.tipo;
  const primeiro = pentes[0]?.capacidadeBytes ?? 0;
  const iguais = pentes.every((m) => m.capacidadeBytes === primeiro);
  const descricao = iguais
    ? `${pentes.length} × ${tamanhoDaMemoria(primeiro)}`
    : pentes.map((m) => tamanhoDaMemoria(m.capacidadeBytes)).join(' + ');
  return `${total} (${juntar([descricao, tipo])})`;
}

export function discosEmTexto(h: Inventario['hardware'] | undefined): string | null {
  const discos = h?.discos ?? [];
  if (discos.length === 0) return null;
  return discos
    .map((d) => {
      const tipo = d.tipo === 'outro' ? '' : d.tipo.toUpperCase();
      const livre = d.livreBytes === null ? null : `livre ${tamanhoDoDisco(d.livreBytes)}`;
      const base = juntar([d.nome, tipo, tamanhoDoDisco(d.tamanhoBytes)]);
      return livre ? `${base} (${livre})` : base;
    })
    .join('; ');
}

export function placasDeVideoEmTexto(h: Inventario['hardware'] | undefined): string | null {
  const gpus = h?.gpus ?? [];
  if (gpus.length === 0) return null;
  return gpus
    .map((g) => (g.memoriaBytes ? `${g.modelo} (${tamanhoDaMemoria(g.memoriaBytes)})` : g.modelo))
    .join('; ');
}

export function antivirusEmTexto(s: Inventario['sistema'] | undefined): string | null {
  const av = s?.antivirus;
  if (!av) return null;
  const produtos = av.produtos.length ? av.produtos.join(', ') : null;
  return juntar([produtos, `(${ESTADO_CURTO[av.estado]})`]);
}

interface LinhaDoBanco extends Record<string, unknown> {
  nome: string;
  unidade: string;
  setor: string | null;
  usuario_atual: string | null;
  sistema_operacional: string | null;
  ip_interno: string | null;
  serial: string | null;
  status_agente: string;
  ultimo_contato_em: Date | string | null;
  dados: Inventario | null;
}

export interface FiltrosDoInventario {
  unidadeId?: string | undefined;
  etiqueta?: string | undefined;
}

export async function relatorioDeInventario(
  tx: Tx,
  cliente: { id: string; razaoSocial: string },
  hoje: string,
  filtros: FiltrosDoInventario = {},
): Promise<RelatorioGerado> {
  const r = await tx.execute<LinhaDoBanco>(sql`
    select m.nome, u.nome as unidade, s.nome as setor, m.usuario_atual, m.sistema_operacional,
           m.ip_interno, coalesce(m.serial, m.serial_coletado) as serial,
           m.status_agente, m.ultimo_contato_em, i.dados
      from maquinas m
      join unidades u on u.id = m.unidade_id
      left join setores s on s.id = m.setor_id
      left join lateral (
        select sn.dados
          from inventario_snapshot sn
          join agentes a on a.id = sn.agente_id and a.maquina_id = m.id and a.revogado_em is null
         where sn.maquina_id = m.id
         order by sn.recebido_em desc, sn.id desc
         limit 1
      ) i on true
     where m.cliente_id = ${cliente.id}
       and m.ativo and not m.pendente_aprovacao
       ${filtros.unidadeId ? sql`and m.unidade_id = ${filtros.unidadeId}` : sql``}
       ${
         filtros.etiqueta
           ? sql`and exists (
               select 1 from maquina_tags mt join tags t on t.id = mt.tag_id
                where mt.maquina_id = m.id and lower(t.nome) = lower(${filtros.etiqueta}))`
           : sql``
       }
     order by lower(m.nome), m.nome
  `);

  let comDados = 0;
  let antivirusAtencao = 0;
  const linhas: Linha[] = r.rows.map((m) => {
    const d = m.dados;
    if (d) comDados++;
    const av = d?.sistema.antivirus;
    if (d && (!av || av.estado === 'atencao' || av.estado === 'nao_monitorado')) antivirusAtencao++;
    const estado = estadoDoAgente(m.status_agente, m.ultimo_contato_em);
    const sistema = d
      ? juntar([d.sistema.nome, d.sistema.versao ? `(${d.sistema.versao})` : null])
      : m.sistema_operacional;
    return {
      nome: m.nome,
      local: juntar([m.unidade, m.setor], ' / '),
      usuario: m.usuario_atual,
      sistema,
      modelo: juntar([d?.maquina.fabricante, d?.maquina.modelo]),
      serial: m.serial,
      processador: processadorEmTexto(d?.hardware),
      memoria: memoriaEmTexto(d?.hardware),
      discos: discosEmTexto(d?.hardware),
      video: placasDeVideoEmTexto(d?.hardware),
      antivirus: antivirusEmTexto(d?.sistema),
      ip: m.ip_interno,
      agente:
        estado === 'sem_agente'
          ? ROTULO_ESTADO_AGENTE[estado]
          : juntar([ROTULO_ESTADO_AGENTE[estado], dataHoraBr(m.ultimo_contato_em)], ', '),
    };
  });

  return {
    tipo: 'inventario',
    titulo: 'Inventário de máquinas',
    periodo: { de: hoje, ate: hoje },
    cliente: cliente.razaoSocial,
    geradoEm: new Date().toISOString(),
    nota: 'Posição de hoje. Processador, memória, discos, vídeo e antivírus vêm do agente; máquina sem agente mostra só o cadastro.',
    secoes: [
      {
        titulo: 'Resumo',
        colunas: [
          { chave: 'indicador', rotulo: 'Indicador' },
          { chave: 'valor', rotulo: 'Valor' },
        ],
        linhas: [
          { indicador: 'Máquinas ativas', valor: linhas.length },
          { indicador: 'Com dados técnicos do agente', valor: comDados },
          { indicador: 'Só com o cadastro (sem dados do agente)', valor: linhas.length - comDados },
          { indicador: 'Antivírus sem proteção ou com atenção', valor: antivirusAtencao },
        ],
      },
      {
        titulo: 'Máquinas',
        colunas: [
          { chave: 'nome', rotulo: 'Máquina', peso: 2.0 },
          { chave: 'local', rotulo: 'Unidade / setor', peso: 1.0 },
          { chave: 'usuario', rotulo: 'Usuário', peso: 0.9 },
          { chave: 'sistema', rotulo: 'Sistema', peso: 1.1 },
          { chave: 'modelo', rotulo: 'Modelo', peso: 1.2 },
          { chave: 'serial', rotulo: 'Série', peso: 1.5 },
          { chave: 'processador', rotulo: 'Processador', peso: 1.7 },
          { chave: 'memoria', rotulo: 'Memória', peso: 1.1 },
          { chave: 'discos', rotulo: 'Discos', peso: 1.7 },
          { chave: 'video', rotulo: 'Placa de vídeo', peso: 1.4 },
          { chave: 'antivirus', rotulo: 'Antivírus', peso: 1.2 },
          { chave: 'ip', rotulo: 'IP', peso: 1.5 },
          { chave: 'agente', rotulo: 'Agente', peso: 1.1 },
        ],
        linhas,
      },
    ],
  };
}
