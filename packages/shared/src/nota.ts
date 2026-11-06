import type { Inventario } from './agente.js';
import { regrasDeDiagnostico } from './nota-diagnostico.js';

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
  /** True when the suggestion is something to buy or a paid service (it goes into the upgrade quote); false for a setting to change. */
  orcavel: boolean;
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

/** Without an update for longer than this, Windows is behind on its fixes. */
const DIAS_SEM_ATUALIZACAO = 60;

/**
 * Rules from the health group (2026-11-05, docs/superpowers/specs/2026-11-05-saude-e-reparos-design.md). A missing part (an older
 * agent, a desktop without a battery, a disk that does not report wear) costs nothing and is not listed: health is extra detail.
 */
function regrasDeSaude(
  inv: Inventario,
  agora: Date,
  perde: (
    codigo: string,
    pontos: number,
    texto: string,
    sugestao: string,
    orcavel?: boolean,
  ) => void,
): void {
  const saude = inv.saude;
  if (!saude) return;

  const discos = saude.discos ?? [];
  const falhando = discos.filter((d) => d.falhaPrevista === true);
  if (falhando.length > 0) {
    perde(
      'disco_falhando',
      40,
      `O HD/SSD ${falhando.map((d) => d.nome).join(', ')} avisa que vai falhar.`,
      'Trocar o HD/SSD com urgência e fazer backup antes.',
    );
  }
  const gastos = discos.filter((d) => d.desgastePercent != null && d.desgastePercent > 90);
  if (gastos.length > 0) {
    perde(
      'ssd_desgastado',
      20,
      `O SSD ${gastos.map((d) => d.nome).join(', ')} já usou mais de 90% da vida útil.`,
      'Trocar o SSD e fazer backup.',
    );
  }

  const falhas = saude.falhas30d;
  if (falhas && falhas.telasAzuis > 3) {
    perde(
      'telas_azuis',
      15,
      `Teve ${falhas.telasAzuis} telas azuis nos últimos 30 dias.`,
      'Investigar memória, HD/SSD e drivers.',
    );
  }
  if (falhas && falhas.desligamentosInesperados > 0) {
    perde(
      'desligamentos_inesperados',
      5,
      `Desligou sem aviso ${falhas.desligamentosInesperados} vez(es) nos últimos 30 dias.`,
      'Verificar a fonte, a energia do local e o aquecimento (limpeza do gabinete, cooler e pasta térmica).',
    );
  }

  // Only a machine that has a battery reports one, so this rule only reaches notebooks.
  const bateria = saude.bateria;
  if (bateria && bateria.capacidadeProjetoMWh > 0) {
    const desgaste = 1 - bateria.capacidadeAtualMWh / bateria.capacidadeProjetoMWh;
    if (desgaste > 0.5) {
      const muito = desgaste > 0.7;
      perde(
        'bateria_desgastada',
        muito ? 8 : 5,
        `A bateria segura ${muito ? 'menos de um terço' : 'menos da metade'} da carga de quando era nova (${Math.round(desgaste * 100)}% de desgaste).`,
        'Trocar a bateria.',
      );
    }
  }

  const ultima = saude.windows?.ultimaAtualizacao;
  if (ultima) {
    const dias = Math.floor((agora.getTime() - Date.parse(`${ultima}T00:00:00Z`)) / 86_400_000);
    if (dias > DIAS_SEM_ATUALIZACAO) {
      perde(
        'sem_atualizacao',
        10,
        `O Windows não recebe atualização há ${dias} dias.`,
        'Rodar o Windows Update.',
        false,
      );
    }
  }

  // Suggestions that cost no points.
  const w11 = saude.win11;
  if (w11 && (w11.tpm2 === false || w11.secureBoot === false || w11.uefi === false)) {
    const falta = [
      w11.tpm2 === false && 'TPM 2.0',
      w11.uefi === false && 'UEFI',
      w11.secureBoot === false && 'Secure Boot',
    ].filter(Boolean);
    perde(
      'sem_windows_11',
      0,
      `Não atende ao Windows 11: falta ${falta.join(', ')}.`,
      'Ativar na BIOS, se a placa tiver, ou planejar a troca da máquina.',
      false,
    );
  }
  if (saude.windows?.bitlocker === 'desligado') {
    perde(
      'bitlocker_desligado',
      0,
      'O HD/SSD do Windows não está criptografado (BitLocker desligado).',
      'Ligar o BitLocker se a máquina guarda dados sensíveis.',
      false,
    );
  }
}

export function notaDaMaquina(
  inv: Inventario | null,
  agora: Date = new Date(),
): NotaDaMaquina | null {
  if (!inv) return null;
  const motivos: MotivoDaNota[] = [];
  const semInformacao: string[] = [];
  const perde = (codigo: string, pontos: number, texto: string, sugestao: string, orcavel = true) =>
    motivos.push({ codigo, pontos, texto, sugestao, orcavel });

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
      const sugestao = 'Liberar espaço ou trocar por um HD/SSD maior.';
      if (livre < 0.1)
        perde('espaco_critico', 15, 'O HD/SSD do Windows está com menos de 10% livre.', sugestao);
      else if (livre < 0.2)
        perde('espaco_baixo', 5, 'O HD/SSD do Windows está com menos de 20% livre.', sugestao);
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
      false,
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

  regrasDeSaude(inv, agora, perde);
  regrasDeDiagnostico(inv, perde);

  // The most urgent reason first, so the screen and the report read in order of importance.
  motivos.sort((a, b) => b.pontos - a.pontos);
  const nota = Math.max(0, 100 - motivos.reduce((s, m) => s + m.pontos, 0));
  return { nota, faixa: faixaDaNota(nota), motivos, semInformacao };
}
