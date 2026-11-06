import {
  ROTULO_ESTADO_AGENTE,
  ROTULO_FAIXA_NOTA,
  estadoDoAgente,
  navegadoresInstalados,
  notaDaMaquina,
  type NotaDaMaquina,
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

// ---------- The columns of the spreadsheet of the parque de máquinas (Sisnor model) ----------

export function tipoEquipamentoEmTexto(m: Inventario['maquina'] | undefined): string | null {
  switch (m?.tipoEquipamento) {
    case 'desktop':
      return 'Desktop';
    case 'notebook':
      return 'Notebook';
    case 'outro':
      return 'Outro';
    default:
      return null;
  }
}

export function conexaoEmTexto(r: Inventario['rede'] | undefined): string | null {
  switch (r?.conexao) {
    case 'wifi':
      return 'Wi-Fi';
    case 'cabo':
      return 'Cabo';
    case 'outro':
      return 'Outro';
    default:
      return null;
  }
}

/** Installed memory in whole GB (binary units, as the system shows it): 17179869184 bytes is 16. */
export function memoriaEmGb(h: Inventario['hardware'] | undefined): number | null {
  if (!h || h.memoriaTotalBytes === null) return null;
  return Math.round(h.memoriaTotalBytes / GB);
}

/** All the disks summed, in GB as they are sold (decimal): 512110190592 bytes is 512. */
export function armazenamentoTotalGb(h: Inventario['hardware'] | undefined): number | null {
  const discos = h?.discos ?? [];
  if (discos.length === 0) return null;
  return Math.round(discos.reduce((soma, d) => soma + d.tamanhoBytes, 0) / 1e9);
}

export function tipoDeDiscoEmTexto(h: Inventario['hardware'] | undefined): string | null {
  const discos = h?.discos ?? [];
  const ssd = discos.some((d) => d.tipo === 'ssd');
  const hdd = discos.some((d) => d.tipo === 'hdd');
  if (ssd && hdd) return 'SSD + HD';
  if (ssd) return 'SSD';
  if (hdd) return 'HD';
  return null;
}

type MonitorDoInventario = NonNullable<Inventario['hardware']['monitores']>[number];

/** The monitor shown in the row of the machine: the one flagged as main, otherwise the one with the most pixels. */
export function monitorPrincipal(
  h: Inventario['hardware'] | undefined,
): MonitorDoInventario | null {
  const lista = h?.monitores ?? [];
  if (lista.length === 0) return null;
  const marcado = lista.find((m) => m.principal);
  if (marcado) return marcado;
  const pixels = (m: MonitorDoInventario) => (m.larguraPx ?? 0) * (m.alturaPx ?? 0);
  return lista.reduce((melhor, m) => (pixels(m) > pixels(melhor) ? m : melhor));
}

/** The monitors as a line to read: 15,5" 1920×1080 144 Hz; 24" 1366×768. What the monitor did not tell is left out. */
export function monitoresEmTexto(h: Inventario['hardware'] | undefined): string | null {
  const textos = (h?.monitores ?? [])
    .map((m) =>
      juntar([
        m.polegadas ? `${decimal.format(m.polegadas)}"` : null,
        m.larguraPx && m.alturaPx ? `${m.larguraPx}×${m.alturaPx}` : null,
        m.hz ? `${m.hz} Hz` : null,
      ]),
    )
    .filter((t): t is string => t !== null);
  return textos.length ? textos.join('; ') : null;
}

/** The number of active monitors; null when the agent is older than 0.15.0 and never said (an empty list is a real 0). */
export function quantidadeDeMonitores(h: Inventario['hardware'] | undefined): number | null {
  if (!h || h.monitores === undefined) return null;
  return h.monitores.length;
}

/**
 * The browsers installed. The agent cannot tell which one is the default (that is a choice of each user), so with more than one the
 * text says "Instalados": it never claims one of them is the main browser.
 */
export function navegadoresEmTexto(software: Inventario['software'] | undefined): string | null {
  const achados = navegadoresInstalados(software);
  if (achados.length === 0) return null;
  return achados.length === 1 ? (achados[0] ?? null) : `Instalados: ${achados.join(', ')}`;
}

/**
 * The suggestions of the diagnostic as one text to read and to put in a spreadsheet cell (David, 2026-11-06): all of them, from the
 * heaviest to the lightest, each with its reason; a purchase or a paid service is marked, a setting to change is not.
 */
export function sugestoesEmTexto(nota: NotaDaMaquina | null): string | null {
  if (!nota) return null;
  if (nota.motivos.length === 0) return 'Nada a melhorar.';
  return nota.motivos
    .map(
      (m, i) => `${i + 1}) ${m.sugestao}${m.orcavel ? ' [compra/serviço]' : ''} Motivo: ${m.texto}`,
    )
    .join(' ');
}

interface LinhaDoBanco extends Record<string, unknown> {
  patrimonio: string | null;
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
    select m.patrimonio, m.nome, u.nome as unidade, s.nome as setor, m.usuario_atual, m.sistema_operacional,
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
  const notas: number[] = [];
  let precisamDeCuidado = 0;
  let emAtencao = 0;
  const linhas: Linha[] = r.rows.map((m) => {
    const d = m.dados;
    if (d) comDados++;
    // The same score as the list, the record and the quote: it comes from the latest inventory of the valid agent.
    const nota = d ? notaDaMaquina(d) : null;
    if (nota) {
      notas.push(nota.nota);
      if (nota.faixa === 'cuidado') precisamDeCuidado++;
      if (nota.faixa === 'atencao') emAtencao++;
    }
    const av = d?.sistema.antivirus;
    if (d && (!av || av.estado === 'atencao' || av.estado === 'nao_monitorado')) antivirusAtencao++;
    const estado = estadoDoAgente(m.status_agente, m.ultimo_contato_em);
    const sistema = d
      ? juntar([d.sistema.nome, d.sistema.versao ? `(${d.sistema.versao})` : null])
      : m.sistema_operacional;
    const tela = monitorPrincipal(d?.hardware);
    return {
      patrimonio: m.patrimonio,
      nome: m.nome,
      tipo: tipoEquipamentoEmTexto(d?.maquina),
      ramGb: memoriaEmGb(d?.hardware),
      armazenamentoGb: armazenamentoTotalGb(d?.hardware),
      tipoDisco: tipoDeDiscoEmTexto(d?.hardware),
      // Text with a comma, not a number: a Brazilian spreadsheet reads 15,5 as a number and 15.5 as the 15th of May.
      monitorPol: tela?.polegadas ? decimal.format(tela.polegadas) : null,
      larguraPx: tela?.larguraPx ?? null,
      alturaPx: tela?.alturaPx ?? null,
      hz: tela?.hz ?? null,
      qtdMonitores: quantidadeDeMonitores(d?.hardware),
      monitores: monitoresEmTexto(d?.hardware),
      conexao: conexaoEmTexto(d?.rede),
      navegador: navegadoresEmTexto(d?.software),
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
      nota: nota?.nota ?? null,
      faixa: nota ? ROTULO_FAIXA_NOTA[nota.faixa] : null,
      sugestoes: sugestoesEmTexto(nota),
    };
  });

  return {
    tipo: 'inventario',
    titulo: 'Inventário de máquinas',
    periodo: { de: hoje, ate: hoje },
    cliente: cliente.razaoSocial,
    geradoEm: new Date().toISOString(),
    nota: 'Posição de hoje. Processador, memória, discos, monitores, conexão, navegadores, vídeo e antivírus vêm do agente; máquina sem agente mostra só o cadastro. A nota (0 a 100) e as sugestões vêm do diagnóstico da máquina: as sugestões marcadas com [compra/serviço] entram no orçamento, as outras são ajustes de configuração. Navegador: o agente não sabe qual é o padrão de cada pessoa, então com mais de um instalado a coluna diz "Instalados".',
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
          {
            indicador: 'Nota média (máquinas com dados do agente)',
            valor: notas.length
              ? Math.round(notas.reduce((a, b) => a + b, 0) / notas.length)
              : null,
          },
          {
            indicador: 'Máquinas que precisam de cuidado (nota abaixo de 50)',
            valor: precisamDeCuidado,
          },
          { indicador: 'Máquinas em atenção (nota de 50 a 79)', valor: emAtencao },
        ],
      },
      {
        titulo: 'Máquinas',
        colunas: [
          // The 16 columns of the spreadsheet of the parque de máquinas (Sisnor model), in its order. `csv` ones are numbers for the
          // spreadsheet only; the screen and the PDF show the monitors, memory and disks as readable text further on (`leitura`).
          { chave: 'patrimonio', rotulo: 'ID / Patrimônio', peso: 0.8 },
          { chave: 'nome', rotulo: 'Hostname', peso: 1.5 },
          { chave: 'tipo', rotulo: 'Tipo de equipamento', peso: 0.8 },
          { chave: 'modelo', rotulo: 'Fabricante / Modelo', peso: 1.3 },
          { chave: 'sistema', rotulo: 'Sistema Operacional', peso: 1.1 },
          { chave: 'processador', rotulo: 'Processador', peso: 1.5 },
          { chave: 'ramGb', rotulo: 'Memória RAM (GB)', peso: 0.7, destino: 'csv' },
          {
            chave: 'armazenamentoGb',
            rotulo: 'Armazenamento total (GB)',
            peso: 0.9,
            destino: 'csv',
          },
          { chave: 'tipoDisco', rotulo: 'Tipo de disco', peso: 0.7, destino: 'csv' },
          { chave: 'monitorPol', rotulo: 'Monitor (polegadas)', peso: 0.7, destino: 'csv' },
          { chave: 'larguraPx', rotulo: 'Resolução - Largura (px)', peso: 0.8, destino: 'csv' },
          { chave: 'alturaPx', rotulo: 'Resolução - Altura (px)', peso: 0.8, destino: 'csv' },
          { chave: 'hz', rotulo: 'Taxa de atualização (Hz)', peso: 0.8, destino: 'csv' },
          { chave: 'qtdMonitores', rotulo: 'Qtd. de monitores', peso: 0.7, destino: 'csv' },
          { chave: 'conexao', rotulo: 'Conexão de rede', peso: 0.7 },
          { chave: 'navegador', rotulo: 'Navegador principal', peso: 1.2 },
          // For reading (screen and PDF), not in the spreadsheet.
          { chave: 'monitores', rotulo: 'Monitores', peso: 1.4, destino: 'leitura' },
          { chave: 'memoria', rotulo: 'Memória (detalhe)', peso: 1.1, destino: 'leitura' },
          { chave: 'discos', rotulo: 'Discos (detalhe)', peso: 1.4, destino: 'leitura' },
          // What the report already had.
          { chave: 'local', rotulo: 'Unidade / setor', peso: 1 },
          { chave: 'usuario', rotulo: 'Usuário', peso: 0.8 },
          { chave: 'serial', rotulo: 'Série', peso: 1.2 },
          { chave: 'video', rotulo: 'Placa de vídeo', peso: 1.2 },
          { chave: 'antivirus', rotulo: 'Antivírus', peso: 1.1 },
          { chave: 'ip', rotulo: 'IP', peso: 1.1 },
          { chave: 'agente', rotulo: 'Agente', peso: 1 },
          // The diagnostic (2026-11-06) in the spreadsheet: the score, the band and every suggestion, one row per machine. The screen and
          // the PDF read it in their own section below, where the long text has room.
          { chave: 'nota', rotulo: 'Nota (0 a 100)', peso: 0.7, destino: 'csv' },
          { chave: 'faixa', rotulo: 'Faixa', peso: 0.9, destino: 'csv' },
          { chave: 'sugestoes', rotulo: 'Sugestões de upgrade', peso: 3.2, destino: 'csv' },
        ],
        linhas,
      },
      {
        // For reading (screen and PDF), not in the spreadsheet: the machines that have data, the worst first, with every suggestion.
        titulo: 'Diagnóstico por máquina',
        colunas: [
          { chave: 'nome', rotulo: 'Hostname', peso: 1.3, destino: 'leitura' },
          { chave: 'nota', rotulo: 'Nota (0 a 100)', peso: 0.7, destino: 'leitura' },
          { chave: 'faixa', rotulo: 'Faixa', peso: 1, destino: 'leitura' },
          { chave: 'sugestoes', rotulo: 'Sugestões de upgrade', peso: 6, destino: 'leitura' },
        ],
        linhas: linhas
          .filter((l) => l.nota !== null)
          .sort(
            (a, b) =>
              Number(a.nota) - Number(b.nota) ||
              String(a.nome).localeCompare(String(b.nome), 'pt-BR'),
          ),
      },
    ],
  };
}
