import type { Inventario } from './agente.js';

// The score of a machine (David, 2026-11-05; docs/superpowers/specs/2026-11-05-nota-e-orcamento-design.md): a triage tool for the
// team. It starts at 100 and loses points for what slows the machine down or leaves it exposed; each lost point is a reason with a
// suggestion. Missing data (an older agent, an unreadable BIOS date) never costs points: it is listed as "no information".

export const FAIXAS_NOTA = ['bom', 'atencao', 'cuidado'] as const;
export type FaixaNota = (typeof FAIXAS_NOTA)[number];

export const ROTULO_FAIXA_NOTA: Record<FaixaNota, string> = {
  bom: 'Bom',
  atencao: 'Atenção',
  cuidado: 'Precisa de cuidado',
};

export interface MotivoDaNota {
  codigo: string;
  pontos: number;
  texto: string;
  sugestao: string;
}

export interface NotaDaMaquina {
  nota: number;
  faixa: FaixaNota;
  motivos: MotivoDaNota[];
  /** What could not be judged: 'memoria', 'disco', 'antivirus', 'windows', 'idade'. */
  semInformacao: string[];
}

const GB = 1024 ** 3;
/** Older than this, the BIOS date says the machine itself is old. */
const ANOS_MAQUINA_VELHA = 8;

export function faixaDaNota(nota: number): FaixaNota {
  if (nota >= 80) return 'bom';
  if (nota >= 50) return 'atencao';
  return 'cuidado';
}

/** The year of a BIOS date in the formats Windows reports (MM/DD/YYYY, YYYY-MM-DD, YYYYMMDD), or null. */
function anoDaBios(data: string | null | undefined): number | null {
  if (!data) return null;
  const m = /\b(19[89]\d|20\d\d)\b/.exec(data) ?? /^(19[89]\d|20\d\d)\d{4}$/.exec(data.trim());
  return m ? Number(m[1]) : null;
}

export function notaDaMaquina(
  inv: Inventario | null,
  agora: Date = new Date(),
): NotaDaMaquina | null {
  if (!inv) return null;
  const motivos: MotivoDaNota[] = [];
  const semInformacao: string[] = [];
  const perde = (codigo: string, pontos: number, texto: string, sugestao: string) =>
    motivos.push({ codigo, pontos, texto, sugestao });

  // The disk where Windows is.
  const disco = inv.hardware?.discos?.find((d) => /^c:/i.test(d.nome.trim()));
  if (!disco) {
    semInformacao.push('disco');
  } else {
    if (disco.tipo === 'hdd') {
      perde(
        'disco_hd',
        25,
        'O Windows está num HD mecânico, que deixa a máquina lenta.',
        'Trocar o HD por um SSD.',
      );
    }
    if (disco.livreBytes != null && disco.tamanhoBytes > 0) {
      const livre = disco.livreBytes / disco.tamanhoBytes;
      const sugestao = 'Liberar espaço ou trocar por um disco maior.';
      if (livre < 0.1)
        perde('espaco_critico', 15, 'O disco do Windows está com menos de 10% livre.', sugestao);
      else if (livre < 0.2)
        perde('espaco_baixo', 5, 'O disco do Windows está com menos de 20% livre.', sugestao);
    }
  }

  // Memory, rounded to whole gigabytes (Windows keeps a little for the video, so 4 GB shows as 3.8).
  const bytes = inv.hardware?.memoriaTotalBytes;
  if (bytes == null || bytes <= 0) {
    semInformacao.push('memoria');
  } else {
    const gb = Math.round(bytes / GB);
    const sugestao = 'Aumentar a memória para 8 GB ou 16 GB.';
    if (gb < 4) perde('memoria_muito_pouca', 30, 'Tem menos de 4 GB de memória.', sugestao);
    else if (gb === 4) perde('memoria_4gb', 20, 'Tem 4 GB de memória.', sugestao);
    else if (gb <= 8) perde('memoria_ate_8gb', 5, `Tem ${gb} GB de memória.`, sugestao);
  }

  // Windows version, from the name the agent reports.
  const nome = inv.sistema?.nome ?? '';
  const versao = /\bWindows\s+(7|8(?:\.1)?|10|11)\b/i.exec(nome)?.[1];
  const sugestaoWindows = 'Atualizar para o Windows 11 ou trocar a máquina.';
  if (!versao) {
    if (/windows/i.test(nome)) semInformacao.push('windows');
  } else if (versao === '7' || versao.startsWith('8')) {
    perde(
      'windows_sem_suporte',
      30,
      `O Windows ${versao} não recebe mais correções de segurança.`,
      sugestaoWindows,
    );
  } else if (versao === '10') {
    perde(
      'windows_10',
      15,
      'O Windows 10 não recebe mais correções de segurança desde outubro de 2025.',
      sugestaoWindows,
    );
  }

  // Antivirus.
  const estado = inv.sistema?.antivirus?.estado;
  if (estado === 'nao_monitorado') {
    perde(
      'antivirus_ausente',
      20,
      'O antivírus não está ativo.',
      'Instalar ou ativar o antivírus.',
    );
  } else if (estado === 'atencao') {
    perde(
      'antivirus_atencao',
      10,
      'O antivírus pede atenção (desatualizado ou com aviso).',
      'Atualizar o antivírus.',
    );
  } else if (estado !== 'protegido') {
    semInformacao.push('antivirus');
  }

  // Age of the machine, from the BIOS date.
  const ano = anoDaBios(inv.hardware?.bios?.data);
  if (ano == null) {
    semInformacao.push('idade');
  } else if (agora.getFullYear() - ano > ANOS_MAQUINA_VELHA) {
    perde(
      'maquina_velha',
      5,
      `A BIOS é de ${ano}: a máquina tem mais de ${ANOS_MAQUINA_VELHA} anos.`,
      'Avaliar a troca do equipamento.',
    );
  }

  const nota = Math.max(0, 100 - motivos.reduce((s, m) => s + m.pontos, 0));
  return { nota, faixa: faixaDaNota(nota), motivos, semInformacao };
}
