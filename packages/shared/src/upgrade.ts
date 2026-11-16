import { z } from 'zod';
import type { Inventario } from './agente.js';
import { nivelDoProcessador, type NivelDoProcessador } from './nota-diagnostico.js';

// The machine report: upgrade or replace (David, 2026-11-14/15; docs/superpowers/specs/2026-11-14-relatorio-da-maquina-design.md). A pure
// reading of the inventory: a verdict, the recommendations in order of effect, how sure we are, what is missing, what to check on site, and an
// approximate price when the price table has one. It NEVER guesses: a part the inventory does not carry is listed as missing, and a processor
// the tables do not know gives low confidence.

const GB = 1024 ** 3;

// ---------- Reference parts (the keys of the price table) ----------

export const PECAS_DE_REFERENCIA = [
  { chave: 'ssd_480gb', rotulo: 'SSD SATA de 480 GB', categoria: 'armazenamento' },
  { chave: 'ram_8gb_ddr3', rotulo: 'Memória 8 GB DDR3', categoria: 'memoria' },
  { chave: 'ram_8gb_ddr4', rotulo: 'Memória 8 GB DDR4', categoria: 'memoria' },
  { chave: 'ram_8gb_ddr5', rotulo: 'Memória 8 GB DDR5', categoria: 'memoria' },
  { chave: 'ram_16gb_ddr3', rotulo: 'Memória 16 GB DDR3', categoria: 'memoria' },
  { chave: 'ram_16gb_ddr4', rotulo: 'Memória 16 GB DDR4', categoria: 'memoria' },
  { chave: 'ram_16gb_ddr5', rotulo: 'Memória 16 GB DDR5', categoria: 'memoria' },
  {
    chave: 'kit_placa_cpu_memoria',
    rotulo: 'Kit placa-mãe, processador e memória (intermediário)',
    categoria: 'upgrade',
  },
  { chave: 'bateria_notebook', rotulo: 'Bateria de notebook (média)', categoria: 'notebook' },
  {
    chave: 'maquina_nova_desktop_entrada',
    rotulo: 'Desktop novo, nível de entrada',
    categoria: 'maquina_nova',
  },
  {
    chave: 'maquina_nova_desktop_intermediaria',
    rotulo: 'Desktop novo, nível intermediário',
    categoria: 'maquina_nova',
  },
  {
    chave: 'maquina_nova_desktop_avancada',
    rotulo: 'Desktop novo, nível avançado',
    categoria: 'maquina_nova',
  },
  {
    chave: 'maquina_nova_notebook_entrada',
    rotulo: 'Notebook novo, nível de entrada',
    categoria: 'maquina_nova',
  },
  {
    chave: 'maquina_nova_notebook_intermediaria',
    rotulo: 'Notebook novo, nível intermediário',
    categoria: 'maquina_nova',
  },
  {
    chave: 'maquina_nova_notebook_avancada',
    rotulo: 'Notebook novo, nível avançado',
    categoria: 'maquina_nova',
  },
  {
    chave: 'processador_lga1151_i7_9700',
    rotulo: 'Processador Core i7-9700 (LGA1151, 8ª/9ª geração)',
    categoria: 'processador',
  },
  {
    chave: 'processador_lga1200_i7_10700',
    rotulo: 'Processador Core i7-10700 (LGA1200)',
    categoria: 'processador',
  },
  {
    chave: 'processador_lga1200_i7_11700',
    rotulo: 'Processador Core i7-11700 (LGA1200)',
    categoria: 'processador',
  },
  {
    chave: 'processador_lga1700_i7_12700',
    rotulo: 'Processador Core i7-12700 (LGA1700)',
    categoria: 'processador',
  },
  {
    chave: 'processador_lga1700_i7_14700',
    rotulo: 'Processador Core i7-14700 (LGA1700)',
    categoria: 'processador',
  },
  {
    chave: 'processador_am4_r7_5700x',
    rotulo: 'Processador Ryzen 7 5700X (AM4, sem vídeo integrado)',
    categoria: 'processador',
  },
  {
    chave: 'processador_am4_r7_5700g',
    rotulo: 'Processador Ryzen 7 5700G (AM4, com vídeo integrado)',
    categoria: 'processador',
  },
  {
    chave: 'processador_am5_r7_7700',
    rotulo: 'Processador Ryzen 7 7700 (AM5)',
    categoria: 'processador',
  },
] as const;
export type ChaveDePreco = (typeof PECAS_DE_REFERENCIA)[number]['chave'];
export const CHAVES_DE_PRECO = PECAS_DE_REFERENCIA.map((p) => p.chave);

/** One row of the price table: the range found, how many stores, when, and who put it (the person, or the routine of a store). */
export interface PrecoDeReferencia {
  minimoCentavos: number;
  medianoCentavos: number;
  maximoCentavos: number;
  lojas: number;
  /** ISO moment. */
  atualizadoEm: string;
  fonte: string;
}
export type PrecosDeReferencia = Partial<Record<string, PrecoDeReferencia>>;

// ---------- The processor ----------

export type TipoDeEquipamento = 'desktop' | 'notebook' | 'outro' | null;
export type MemoriaDaPlataforma = 'DDR3' | 'DDR4' | 'DDR5' | 'DDR3_ou_DDR4' | 'DDR4_ou_DDR5';
export type SimNaoDesconhecido = 'sim' | 'nao' | 'desconhecido';

export interface PerfilDoProcessador {
  familia: 'intel_core' | 'amd_ryzen' | 'outro';
  geracao: number | null;
  /** Only for desktop parts: a notebook processor is soldered, it has no socket. */
  socket: string | null;
  igpu: SimNaoDesconhecido;
  soldado: 'sim' | 'provavelmente' | 'nao' | 'desconhecido';
  /** What memory the platform takes (several kinds when it can take more than one). */
  memoria: MemoriaDaPlataforma | null;
  nivel: NivelDoProcessador;
  /** The tables know this processor (or it is old enough to be sure). Never true by guessing. */
  reconhecido: boolean;
  /** The suffix says it is a notebook part (U, Y, H, HQ, P, M, G1 to G7). */
  movel: boolean;
  /** The socket (or "BGA", soldered) was READ from the BIOS of the machine (agent 0.24.0), not deduced from the name. */
  socketLido: boolean;
}

const SEM_PERFIL: PerfilDoProcessador = {
  familia: 'outro',
  geracao: null,
  socket: null,
  igpu: 'desconhecido',
  soldado: 'desconhecido',
  memoria: null,
  nivel: null,
  reconhecido: false,
  movel: false,
  socketLido: false,
};

const SOCKET_INTEL: Record<number, string> = {
  2: 'LGA1155',
  3: 'LGA1155',
  4: 'LGA1150',
  5: 'LGA1150',
  6: 'LGA1151',
  7: 'LGA1151',
  8: 'LGA1151',
  9: 'LGA1151',
  10: 'LGA1200',
  11: 'LGA1200',
  12: 'LGA1700',
  13: 'LGA1700',
  14: 'LGA1700',
};

function memoriaIntel(geracao: number, movel: boolean): MemoriaDaPlataforma {
  if (geracao <= 5) return 'DDR3';
  if (geracao <= 7) return 'DDR3_ou_DDR4';
  if (geracao <= 11) return 'DDR4';
  return movel ? 'DDR4_ou_DDR5' : 'DDR4_ou_DDR5';
}

/** Reads what the tables know of a processor from the name Windows gives it. Anything not recognised stays "unknown": it never guesses. */
export function perfilDoProcessador(
  modelo: string | null | undefined,
  tipo: TipoDeEquipamento,
  socketLido?: string | null,
): PerfilDoProcessador {
  return refinarComOSocketLido(perfilPeloNome(modelo, tipo), socketLido);
}

/**
 * What the BIOS says of the socket beats the deduction from the name (agent 0.24.0). "BGA" in the label means the processor is soldered; a
 * recognised socket label (LGA1151, AM4...) means it is socketed. Any other label (the makers write all sorts of things) is not trusted.
 */
function refinarComOSocketLido(
  p: PerfilDoProcessador,
  socketLido?: string | null,
): PerfilDoProcessador {
  const texto = (socketLido ?? '').trim();
  if (!texto) return p;
  if (/bga/i.test(texto)) return { ...p, soldado: 'sim', socket: null, socketLido: true };
  const m = /\b(lga\s*-?\s*\d{3,4}|am[2345]|fm[12]|r?pga\s*-?\s*\d{3,4})\b/i.exec(texto);
  if (m) {
    return {
      ...p,
      soldado: 'nao',
      socket: (m[1] ?? '').replace(/[\s-]/g, '').toUpperCase(),
      socketLido: true,
    };
  }
  return p;
}

function perfilPeloNome(
  modelo: string | null | undefined,
  tipo: TipoDeEquipamento,
): PerfilDoProcessador {
  const m = (modelo ?? '')
    .toLowerCase()
    .replace(/\(r\)|\(tm\)|\(c\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!m) return { ...SEM_PERFIL };
  const nivel = nivelDoProcessador(modelo);

  // Intel Core i3/i5/i7/i9: "i5-8250U", "i7-9700F", "i3-1005G1".
  const core = /\bi[3579][ -]?(\d{3,5})([a-z]{0,2})(\d)?\b/.exec(m);
  if (core && /\bcore\b/.test(m)) {
    const numero = core[1] ?? '';
    const letras = core[2] ?? '';
    const digitoFinal = core[3] ?? '';
    let geracao: number;
    if (numero.length === 3) geracao = 1;
    else if (numero.length === 5) geracao = Number(numero.slice(0, 2));
    else geracao = numero.startsWith('1') ? Number(numero.slice(0, 2)) : Number(numero[0]);
    const movel =
      /^(u|y|h|hq|hk|p|m|l)$/.test(letras) || (letras === 'g' && /^[1-7]$/.test(digitoFinal));
    return {
      familia: 'intel_core',
      geracao,
      socket: movel ? null : (SOCKET_INTEL[geracao] ?? null),
      igpu: geracao < 2 ? 'desconhecido' : /f/.test(letras) && !movel ? 'nao' : 'sim',
      soldado: soldado(movel, tipo),
      memoria: memoriaIntel(geracao, movel),
      nivel,
      reconhecido: true,
      movel,
      socketLido: false,
    };
  }
  if (/core\s*\(?tm\)?\s*ultra|core ultra/.test(m)) {
    return {
      ...SEM_PERFIL,
      familia: 'intel_core',
      geracao: 15,
      igpu: 'sim',
      memoria: 'DDR5',
      reconhecido: true,
      nivel,
    };
  }

  // AMD Ryzen: "Ryzen 5 3600", "Ryzen 5 5600G", "Ryzen 7 7700X", "Ryzen 5 5500U".
  const ryzen = /\bryzen [3579] (?:pro )?(\d)(\d{3})([a-z]{0,3})/.exec(m);
  if (ryzen) {
    const serie = Number(ryzen[1]);
    const sufixo = ryzen[3] ?? '';
    const movel = /^(u|h|hs|hx)/.test(sufixo);
    const am5 = serie >= 7;
    return {
      familia: 'amd_ryzen',
      geracao: serie,
      socket: movel ? null : am5 ? 'AM5' : 'AM4',
      igpu: movel
        ? 'sim'
        : am5
          ? /f/.test(sufixo)
            ? 'nao'
            : 'sim'
          : /^g/.test(sufixo)
            ? 'sim'
            : 'nao',
      soldado: soldado(movel, tipo),
      memoria: am5 ? 'DDR5' : 'DDR4',
      nivel,
      reconhecido: true,
      movel,
      socketLido: false,
    };
  }

  // Old families that the rules of the score already recognise (Core 2, Pentium D, Atom, FX, Phenom...): sure it is old, nothing else.
  if (nivel === 'muito_antigo') {
    return {
      ...SEM_PERFIL,
      nivel,
      reconhecido: true,
      memoria: null,
      soldado: tipo === 'notebook' ? 'provavelmente' : 'desconhecido',
    };
  }
  return { ...SEM_PERFIL, nivel };
}

function soldado(movel: boolean, tipo: TipoDeEquipamento): PerfilDoProcessador['soldado'] {
  if (movel) return 'provavelmente';
  if (tipo === 'desktop') return 'nao';
  return 'desconhecido';
}

// ---------- The memory kind (its own field: the technician may correct it) ----------

export type TipoDeMemoria = 'DDR3' | 'DDR4' | 'DDR5';
export interface MemoriaDaMaquina {
  valor: TipoDeMemoria | null;
  /** leitura: Windows said it. deducao: the platform takes only this kind. tecnico: typed by the team. desconhecido: nothing says. */
  fonte: 'leitura' | 'deducao' | 'tecnico' | 'desconhecido';
}

function lerTipoDeMemoria(texto: string | null | undefined): TipoDeMemoria | null {
  const m = /ddr\s*([345])/i.exec(texto ?? '');
  return m ? (`DDR${m[1]}` as TipoDeMemoria) : null;
}

/** The reading beats the deduction, and what the technician typed beats both. */
export function tipoDeMemoria(inv: Inventario, manual?: TipoDeMemoria | null): MemoriaDaMaquina {
  if (manual) return { valor: manual, fonte: 'tecnico' };
  for (const modulo of inv.hardware?.memoriaModulos ?? []) {
    const lido = lerTipoDeMemoria(modulo.tipo);
    if (lido) return { valor: lido, fonte: 'leitura' };
  }
  const perfil = perfilDoProcessador(
    inv.hardware?.processador?.modelo,
    inv.maquina?.tipoEquipamento ?? null,
  );
  if (perfil.memoria === 'DDR3' || perfil.memoria === 'DDR4' || perfil.memoria === 'DDR5') {
    return { valor: perfil.memoria, fonte: 'deducao' };
  }
  return { valor: null, fonte: 'desconhecido' };
}

// ---------- The analysis ----------

export const VEREDITOS_DE_UPGRADE = [
  'vale_a_pena_manter',
  'upgrade_simples',
  'upgrade_com_placa',
  'trocar_maquina',
  'conferir_no_local',
] as const;
export type VereditoDeUpgrade = (typeof VEREDITOS_DE_UPGRADE)[number];

export const ROTULO_VEREDITO: Record<VereditoDeUpgrade, string> = {
  vale_a_pena_manter: 'Vale a pena manter',
  upgrade_simples: 'Upgrade simples resolve',
  upgrade_com_placa: 'Upgrade passa por trocar a placa',
  trocar_maquina: 'Trocar a máquina',
  conferir_no_local: 'Conferir no local',
};

export type ConfiancaDaAnalise = 'alta' | 'media' | 'baixa';
export const ROTULO_CONFIANCA: Record<ConfiancaDaAnalise, string> = {
  alta: 'Confiança alta',
  media: 'Confiança média',
  baixa: 'Confiança baixa',
};

/** What the inventory does not carry (yet): shown instead of guessed. */
export const ROTULO_DADO_QUE_FALTA: Record<string, string> = {
  slots_de_memoria:
    'Quantos slots de memória a máquina tem e quantos estão livres (vem do agente 0.24.0)',
  socket_do_processador: 'O socket do processador lido da máquina (vem do agente 0.24.0)',
  tipo_de_memoria: 'O tipo da memória (DDR3, DDR4 ou DDR5): o Windows não informou',
  monitor: 'O modelo do monitor: o Windows não informou',
  tipo_de_equipamento: 'Se é desktop ou notebook',
};

export interface CustoAproximado {
  minimoCentavos: number;
  medianoCentavos: number;
  maximoCentavos: number;
  lojas: number;
  atualizadoEm: string;
  fonte: string;
  /** What the price is of ("Memória 8 GB DDR4"). */
  peca: string;
}

export interface Recomendacao {
  codigo: string;
  titulo: string;
  porque: string;
  /** Higher is more urgent; 0 is only an information. */
  prioridade: number;
  /** null: the price table has no price for this (or the part cannot be chosen without guessing). */
  custo: CustoAproximado | null;
  /** What the technician must check on site before buying. */
  conferir: string[];
}

export interface AnaliseDeUpgrade {
  veredito: VereditoDeUpgrade;
  confianca: ConfiancaDaAnalise;
  resumo: string;
  tipoDeEquipamento: TipoDeEquipamento;
  processador: PerfilDoProcessador;
  memoria: MemoriaDaMaquina;
  /** The most memory the PLATFORM (socket) takes, from the table; null when the socket is not known. The board may take less. */
  memoriaMaximaDaPlataformaGb: number | null;
  /** The memory slots read from the SMBIOS table (agent 0.24.0); null when the machine did not send them. */
  arranjo: {
    slots: number;
    livres: number;
    soldada: boolean | null;
    maximoBytes: number | null;
  } | null;
  recomendacoes: Recomendacao[];
  dadosQueFaltam: string[];
}

export interface OpcoesDaAnalise {
  /** The memory kind typed by the technician. */
  memoriaManual?: TipoDeMemoria | null;
  /** Today (for the age of the video driver); the clock by default. */
  agora?: Date;
}

const DEDICADA = /nvidia|geforce|quadro|radeon (rx|r[579]|pro)|\barc\b/i;

const RESUMO: Record<VereditoDeUpgrade, string> = {
  vale_a_pena_manter: 'A máquina atende bem. Não há upgrade que valha a pena agora.',
  upgrade_simples: 'Dá para melhorar com peças simples, sem trocar a placa-mãe.',
  upgrade_com_placa:
    'A placa e o processador são antigos demais: o upgrade passa por trocar placa-mãe, processador e memória, o que custa perto de uma máquina nova. Compare antes de decidir.',
  trocar_maquina:
    'O processador é antigo e fica soldado na placa, então não dá para trocar só ele. O mais indicado é comprar uma máquina nova.',
  conferir_no_local:
    'Faltam dados para decidir com segurança. Confira no local (tipo do equipamento, slots de memória e socket) antes de recomendar.',
};

function custoDe(chave: string | null, precos: PrecosDeReferencia): CustoAproximado | null {
  if (!chave) return null;
  const p = precos[chave];
  if (!p) return null;
  const peca = PECAS_DE_REFERENCIA.find((x) => x.chave === chave)?.rotulo ?? chave;
  return { ...p, peca };
}

/** The most memory each platform takes (the board may take less; the BIOS reading, when there is one, wins). */
const MEMORIA_MAXIMA_POR_SOCKET: Record<string, number> = {
  LGA1155: 32,
  LGA1150: 32,
  LGA1151: 64,
  LGA1200: 128,
  LGA1700: 128,
  AM4: 128,
  AM5: 192,
};

/** i3/Ryzen 3 = 3 ... i9/Ryzen 9 = 9; null when the name has no tier. */
function faixaDoModelo(modelo: string | null | undefined): number | null {
  const m = /\bi([3579])[ -]|ryzen ([3579]) /i.exec(modelo ?? '');
  return m ? Number(m[1] ?? m[2]) : null;
}

interface ProcessadorSugerido {
  nome: string;
  chave: ChaveDePreco;
  conferir: string;
}

/**
 * The best processor that fits the SAME board, by the platform of the current one (the generation tells the chipset family). Only modern
 * desktop platforms: an old one does not reach Windows 11 by a processor swap, and a notebook processor is soldered.
 */
function melhorProcessadorDaPlataforma(
  p: PerfilDoProcessador,
  temDedicada: boolean,
): ProcessadorSugerido | null {
  if (p.familia === 'intel_core' && p.geracao !== null) {
    if (p.geracao === 8 || p.geracao === 9)
      return {
        nome: 'Core i7-9700',
        chave: 'processador_lga1151_i7_9700',
        conferir:
          'Conferir se a BIOS está atualizada para a 9ª geração (placas Z370 e H310 mais antigas pedem atualização).',
      };
    if (p.geracao === 10)
      return {
        nome: 'Core i7-10700',
        chave: 'processador_lga1200_i7_10700',
        conferir:
          'A 11ª geração só entra em placa da série 500 ou H470/Z490 com BIOS atualizada; o i7-10700 entra em qualquer placa LGA1200.',
      };
    if (p.geracao === 11)
      return {
        nome: 'Core i7-11700',
        chave: 'processador_lga1200_i7_11700',
        conferir: 'Conferir a BIOS atualizada.',
      };
    if (p.geracao === 12)
      return {
        nome: 'Core i7-12700',
        chave: 'processador_lga1700_i7_12700',
        conferir:
          'A 13ª e a 14ª geração também entram nesta placa, com a BIOS atualizada (conferir o chipset no manual da placa).',
      };
    if (p.geracao === 13 || p.geracao === 14)
      return {
        nome: 'Core i7-14700',
        chave: 'processador_lga1700_i7_14700',
        conferir:
          'Conferir a BIOS atualizada (inclui a correção da Intel de 2024 para a 13ª e a 14ª geração).',
      };
  }
  if (p.familia === 'amd_ryzen' && p.geracao !== null) {
    if (p.socket === 'AM4' && p.geracao >= 2) {
      const conferir =
        'Placas A320, B350 e X370 precisam de BIOS atualizada para a série 5000, e algumas A320 não aceitam: conferir o modelo da placa no site do fabricante.';
      return temDedicada
        ? { nome: 'Ryzen 7 5700X', chave: 'processador_am4_r7_5700x', conferir }
        : {
            nome: 'Ryzen 7 5700G',
            chave: 'processador_am4_r7_5700g',
            conferir: `${conferir} Sem placa de vídeo dedicada, é preciso um Ryzen com vídeo integrado (final G).`,
          };
    }
    if (p.socket === 'AM5')
      return {
        nome: 'Ryzen 7 7700',
        chave: 'processador_am5_r7_7700',
        conferir: 'Conferir a BIOS atualizada.',
      };
  }
  return null;
}

export function analiseDeUpgrade(
  inv: Inventario | null,
  precos: PrecosDeReferencia,
  opcoes: OpcoesDaAnalise = {},
): AnaliseDeUpgrade | null {
  if (!inv) return null;
  const tipo: TipoDeEquipamento = inv.maquina?.tipoEquipamento ?? null;
  const perfil = perfilDoProcessador(
    inv.hardware?.processador?.modelo,
    tipo,
    inv.hardware?.processadorSocket,
  );
  const memoria = tipoDeMemoria(inv, opcoes.memoriaManual);
  const arranjo = inv.hardware?.memoriaArranjo ?? null;
  const agora = opcoes.agora ?? new Date();
  const bytes = inv.hardware?.memoriaTotalBytes;
  const gb = bytes != null && bytes > 0 ? Math.round(bytes / GB) : null;
  const modulos = inv.hardware?.memoriaModulos ?? [];
  const disco = inv.hardware?.discos?.find((d) => /^c:/i.test(d.nome.trim()));
  const hdd = disco?.tipo === 'hdd';
  const versao = /\bWindows\s+(7|8(?:\.1)?|10|11)\b/i.exec(inv.sistema?.nome ?? '')?.[1];
  const windowsAntigo = versao === '7' || versao === '10' || (versao?.startsWith('8') ?? false);
  const movel =
    perfil.soldado === 'sim' || perfil.soldado === 'provavelmente' || tipo === 'notebook';
  const velho = perfil.nivel === 'muito_antigo';
  const antigo = perfil.nivel === 'antigo';
  const recs: Recomendacao[] = [];
  const faltam = new Set<string>();
  if (!arranjo) faltam.add('slots_de_memoria');
  if (!perfil.socketLido) faltam.add('socket_do_processador');
  const memoriaSoldadaSemSlot = arranjo?.soldada === true && arranjo.livres === 0;
  if (memoria.valor === null) faltam.add('tipo_de_memoria');
  if (tipo === null || tipo === 'outro') faltam.add('tipo_de_equipamento');

  const tierDaMaquinaNova = velho || (gb !== null && gb <= 4) ? 'entrada' : 'intermediaria';
  const chaveMaquinaNova = `maquina_nova_${movel ? 'notebook' : 'desktop'}_${tierDaMaquinaNova}`;
  const nomeDoTier = tierDaMaquinaNova === 'entrada' ? 'de entrada' : 'intermediária';

  // ---------- The verdict ----------
  let veredito: VereditoDeUpgrade;
  if (!perfil.reconhecido) {
    veredito =
      hdd || (gb !== null && gb <= 4) || windowsAntigo ? 'conferir_no_local' : 'vale_a_pena_manter';
  } else if ((tipo === null || tipo === 'outro') && movel && (velho || antigo)) {
    veredito = 'conferir_no_local';
  } else if (movel && memoriaSoldadaSemSlot && gb !== null && gb <= 4) {
    veredito = 'trocar_maquina';
  } else if (movel && (velho || (antigo && windowsAntigo))) {
    veredito = 'trocar_maquina';
  } else if (!movel && (velho || (antigo && windowsAntigo))) {
    veredito = 'upgrade_com_placa';
  } else if (
    hdd ||
    (gb !== null && gb <= 4) ||
    (movel && gb !== null && gb <= 8) ||
    windowsAntigo
  ) {
    veredito = 'upgrade_simples';
  } else {
    veredito = 'vale_a_pena_manter';
  }

  // ---------- The recommendations ----------
  if (veredito === 'trocar_maquina') {
    recs.push({
      codigo: 'trocar_maquina',
      titulo: `Comprar um ${movel ? 'notebook' : 'computador'} novo, ${nomeDoTier}`,
      porque:
        memoriaSoldadaSemSlot && gb !== null && gb <= 4
          ? `A memória de ${gb} GB é soldada na placa e não há slot livre: ela não cresce, e o resto da máquina também não compensa um upgrade.`
          : 'O processador é antigo e soldado na placa: trocar só ele não é possível, e trocar a placa equivale a comprar outra máquina.',
      prioridade: 100,
      custo: custoDe(chaveMaquinaNova, precos),
      conferir: [
        'Confirmar no local o modelo do notebook e o que o cliente faz nele, para escolher a faixa certa.',
      ],
    });
  }
  if (veredito === 'upgrade_com_placa') {
    recs.push({
      codigo: 'trocar_placa_e_processador',
      titulo: 'Trocar placa-mãe, processador e memória',
      porque: antigo
        ? 'O processador não é aceito pelo Windows 11 e o Windows 10 já não recebe correções de segurança.'
        : 'O processador e a plataforma são antigos (memória DDR3 ou mais velha): peças novas não encaixam na placa atual.',
      prioridade: 95,
      custo: custoDe('kit_placa_cpu_memoria', precos),
      conferir: [
        'Conferir a fonte de alimentação e o gabinete (não dá para ler pelo sistema) e se a placa de vídeo atual serve.',
      ],
    });
    recs.push({
      codigo: 'comparar_com_maquina_nova',
      titulo: 'Comparar o upgrade com uma máquina nova',
      porque:
        'Quando o upgrade chega perto do preço de uma máquina nova, a máquina nova costuma compensar: vem com garantia e Windows 11.',
      prioridade: 94,
      custo: custoDe(chaveMaquinaNova, precos),
      conferir: [],
    });
  }
  if (antigo && windowsAntigo && !movel) {
    recs.push({
      codigo: 'windows_11_nao_instala',
      titulo: 'O Windows 11 não instala neste processador',
      porque:
        'O processador é de uma geração que o Windows 11 não aceita, e o Windows 10 já não recebe atualizações de segurança desde outubro de 2025.',
      prioridade: 96,
      custo: null,
      conferir: [
        'Confirmar na BIOS se TPM 2.0 e inicialização segura estão desligados: com o processador desta geração, mesmo ligados o Windows 11 não é aceito.',
      ],
    });
  }

  if (veredito !== 'trocar_maquina') {
    if (hdd) {
      recs.push({
        codigo: 'trocar_hd_por_ssd',
        titulo: 'Trocar o HD por um SSD',
        porque:
          'O Windows está num HD mecânico. É o upgrade de maior efeito: a máquina liga e abre programas várias vezes mais rápido.',
        prioridade: 100,
        custo: custoDe('ssd_480gb', precos),
        conferir: movel
          ? ['Conferir se o notebook usa HD de 2,5 polegadas (a maioria usa) e o tipo de conexão.']
          : ['Conferir se há espaço e cabo SATA livre.'],
      });
    }
    // With a new board the memory comes in the kit (it is a new platform): no point in upgrading the old one.
    if (
      veredito !== 'upgrade_com_placa' &&
      gb !== null &&
      (gb <= 4 || (gb <= 8 && (movel || modulos.length > 0)))
    ) {
      const maximoGb = arranjo?.maximoBytes ? Math.floor(arranjo.maximoBytes / GB) : null;
      let alvo = gb <= 4 ? 8 : 16;
      if (maximoGb !== null && maximoGb < alvo) alvo = maximoGb;
      const tipoDaPeca = memoria.valor ? memoria.valor.toLowerCase() : null;
      if (memoriaSoldadaSemSlot) {
        recs.push({
          codigo: 'memoria_soldada',
          titulo: 'A memória é soldada e não dá para aumentar',
          porque:
            `A memória (${gb} GB) é soldada na placa e não há slot livre. ${gb <= 8 ? 'Se ela for pouca para o uso do cliente, o caminho é trocar a máquina.' : ''}`.trim(),
          prioridade: 30,
          custo: null,
          conferir: [
            'Confirmar no local no manual do modelo: alguns têm um slot extra escondido sob a tampa.',
          ],
        });
      } else if (maximoGb !== null && alvo <= gb) {
        // Already at the most the board takes: nothing to recommend.
      } else {
        const conferirMemoria: string[] = [];
        if (arranjo) {
          conferirMemoria.push(
            arranjo.livres > 0
              ? `Há ${arranjo.livres} ${arranjo.livres === 1 ? 'slot livre' : 'slots livres'} de ${arranjo.slots}${arranjo.soldada ? ' (parte da memória é soldada, o pente novo soma a ela)' : ''}.`
              : `Os ${arranjo.slots} slots estão ocupados: é preciso trocar os pentes por outros maiores.`,
          );
          if (maximoGb !== null) conferirMemoria.push(`A placa aceita no máximo ${maximoGb} GB.`);
        } else {
          conferirMemoria.push(
            movel
              ? 'Notebook: conferir se há slot de memória livre ou se a memória é soldada (em muitos modelos finos ela é soldada e não dá para trocar).'
              : 'Conferir quantos slots de memória estão livres.',
          );
        }
        conferirMemoria.push(
          memoria.valor === null
            ? 'Conferir o tipo da memória (DDR3, DDR4 ou DDR5) no pente ou na etiqueta: o Windows não informou.'
            : `Usar memória ${memoria.valor} (${memoria.fonte === 'leitura' ? 'lido do Windows' : memoria.fonte === 'tecnico' ? 'informado pelo técnico' : 'deduzido do processador, conferir'}).`,
        );
        recs.push({
          codigo: 'aumentar_memoria',
          titulo: `Aumentar a memória para ${alvo} GB`,
          porque:
            gb <= 4
              ? `Tem só ${gb} GB: o Windows e o navegador já ocupam quase tudo.`
              : `Tem ${gb} GB: ${alvo} GB deixa a máquina folgada para vários programas.`,
          prioridade: gb <= 4 ? 90 : 40,
          custo: tipoDaPeca ? custoDe(`ram_${alvo}gb_${tipoDaPeca}`, precos) : null,
          conferir: conferirMemoria,
        });
      }
    }
    if (
      veredito !== 'upgrade_com_placa' &&
      !movel &&
      tipo === 'desktop' &&
      modulos.length === 1 &&
      (arranjo === null || arranjo.livres > 0) &&
      gb !== null &&
      gb >= 4
    ) {
      recs.push({
        codigo: 'canal_duplo',
        titulo: 'Colocar um segundo pente de memória igual',
        porque:
          'Com um pente só, a memória trabalha em canal simples. Dois pentes iguais ativam o canal duplo e deixam a máquina mais rápida.',
        prioridade: 40,
        custo: null,
        conferir: ['Conferir se há um segundo slot livre e a velocidade do pente atual.'],
      });
    }
    const sugerido =
      !movel && tipo === 'desktop' && perfil.nivel === null && veredito !== 'upgrade_com_placa'
        ? melhorProcessadorDaPlataforma(
            perfil,
            (inv.hardware?.gpus ?? []).some((g) => DEDICADA.test(g.modelo)),
          )
        : null;
    const faixaAtual = faixaDoModelo(inv.hardware?.processador?.modelo);
    if (sugerido && faixaAtual !== null && faixaAtual < 7) {
      recs.push({
        codigo: 'trocar_processador',
        titulo: `Trocar o processador por um ${sugerido.nome}, sem trocar a placa`,
        porque: `É o melhor processador que esta placa aceita. Vale quando o cliente precisa de mais desempenho (programas pesados, muitas abas, planilhas grandes); para uso de escritório leve o atual atende.`,
        prioridade: 15,
        custo: custoDe(sugerido.chave, precos),
        conferir: [
          sugerido.conferir,
          'Conferir o cooler: o processador novo pode precisar de um melhor.',
        ],
      });
    }
    if (windowsAntigo && !antigo && !velho) {
      recs.push({
        codigo: 'atualizar_windows',
        titulo: 'Atualizar para o Windows 11',
        porque:
          'O Windows 10 não recebe mais correções de segurança desde outubro de 2025. O processador desta máquina aceita o Windows 11.',
        prioridade: 60,
        custo: null,
        conferir: ['Conferir TPM 2.0 e inicialização segura ligados na BIOS antes de atualizar.'],
      });
    }
  }

  const bateria = inv.saude?.bateria;
  if (tipo === 'notebook' && bateria && bateria.capacidadeProjetoMWh > 0) {
    const desgaste = 1 - bateria.capacidadeAtualMWh / bateria.capacidadeProjetoMWh;
    if (desgaste > 0.5) {
      recs.push({
        codigo: 'trocar_bateria',
        titulo: 'Trocar a bateria',
        porque: `A bateria perdeu ${Math.round(desgaste * 100)}% da capacidade original.`,
        prioridade: 50,
        custo: custoDe('bateria_notebook', precos),
        conferir: ['Conferir o modelo exato da bateria no fundo do notebook.'],
      });
    }
  }

  const gpus = inv.hardware?.gpus ?? [];
  if (perfil.igpu === 'sim' && gpus.length > 0 && !gpus.some((g) => DEDICADA.test(g.modelo))) {
    recs.push({
      codigo: 'sem_placa_de_video',
      titulo: 'Não precisa de placa de vídeo',
      porque:
        'O processador tem vídeo integrado e a máquina roda programas de escritório sem placa dedicada. Só compense a placa para jogos, edição ou vários monitores.',
      prioridade: 0,
      custo: null,
      conferir: [],
    });
  }

  const monitores = inv.hardware?.monitores ?? [];
  const semNome = monitores.find((m) => !m.modelo);
  if (semNome) {
    faltam.add('monitor');
    const codigo = semNome.codigoProduto ?? null;
    recs.push({
      codigo: 'monitor_nao_identificado',
      titulo: 'Monitor sem modelo identificado',
      porque: codigo
        ? `O monitor${semNome.fabricante ? ` (fabricante ${semNome.fabricante})` : ''} não informa o nome. O código do produto é ${codigo}: pesquise esse código com o fabricante para achar o modelo.`
        : 'O Windows não informou o modelo de um monitor. Sem ele não dá para saber a resolução ideal nem o tipo de cabo.',
      prioridade: 10,
      custo: null,
      conferir: [
        'Ver no local a etiqueta atrás do monitor (modelo e resolução) e o tipo de cabo (HDMI, DisplayPort ou VGA).',
      ],
    });
  }
  if (monitores.some((m) => m.entrada === 'analogica')) {
    recs.push({
      codigo: 'monitor_vga',
      titulo: 'Monitor ligado por cabo analógico (VGA)',
      porque:
        'O cabo VGA limita a nitidez e pode causar tela tremida ou borrada. Se o monitor e a máquina têm HDMI ou DisplayPort, o cabo digital resolve.',
      prioridade: 20,
      custo: null,
      conferir: ['Ver no local quais entradas o monitor e a máquina têm antes de comprar o cabo.'],
    });
  }

  const driverAntigo = gpus.find((g) => {
    if (!g.dataDoDriver) return false;
    const idade = agora.getTime() - Date.parse(g.dataDoDriver);
    return idade > 2 * 365 * 86_400_000;
  });
  if (driverAntigo) {
    recs.push({
      codigo: 'driver_de_video_antigo',
      titulo: 'Atualizar o driver de vídeo',
      porque: `O driver de vídeo é de ${driverAntigo.dataDoDriver}, com mais de dois anos. Driver velho é causa comum de tela que trava, pisca ou fica com a imagem errada.`,
      prioridade: 30,
      custo: null,
      conferir: [
        'Baixar o driver do site do fabricante da máquina ou da placa de vídeo, não de programa de terceiros.',
      ],
    });
  }

  recs.sort((a, b) => b.prioridade - a.prioridade);
  const dadosQueFaltam = [...faltam];
  // The analysis never says "alta" while the slots and the socket are not read from the machine.
  const confianca: ConfiancaDaAnalise = !perfil.reconhecido
    ? 'baixa'
    : dadosQueFaltam.length === 0
      ? 'alta'
      : 'media';
  return {
    veredito,
    confianca,
    resumo: RESUMO[veredito],
    tipoDeEquipamento: tipo,
    processador: perfil,
    memoria,
    memoriaMaximaDaPlataformaGb: perfil.socket
      ? (MEMORIA_MAXIMA_POR_SOCKET[perfil.socket] ?? null)
      : null,
    arranjo: arranjo
      ? {
          slots: arranjo.slots,
          livres: arranjo.livres,
          soldada: arranjo.soldada,
          maximoBytes: arranjo.maximoBytes,
        }
      : null,
    recomendacoes: recs,
    dadosQueFaltam,
  };
}

// ---------- Inputs and answers of the API ----------

export const definirPrecoSchema = z
  .object({
    minimoCentavos: z
      .number()
      .int('Use centavos, em número inteiro.')
      .min(0, 'O preço não pode ser negativo.'),
    medianoCentavos: z
      .number()
      .int('Use centavos, em número inteiro.')
      .min(0, 'O preço não pode ser negativo.'),
    maximoCentavos: z
      .number()
      .int('Use centavos, em número inteiro.')
      .min(0, 'O preço não pode ser negativo.')
      .max(100_000_000, 'O preço máximo é de 1 milhão de reais.'),
    lojas: z.number().int().min(0).max(999).default(0),
  })
  .strict()
  .refine((p) => p.minimoCentavos <= p.medianoCentavos && p.medianoCentavos <= p.maximoCentavos, {
    message: 'O preço mínimo não pode ser maior que o mediano, nem o mediano maior que o máximo.',
    path: ['minimoCentavos'],
  });
export type DefinirPreco = z.input<typeof definirPrecoSchema>;

export const informarMemoriaSchema = z
  .object({ tipo: z.enum(['DDR3', 'DDR4', 'DDR5']).nullable() })
  .strict();

export interface LinhaDePreco {
  chave: string;
  rotulo: string;
  categoria: string;
  preco: PrecoDeReferencia | null;
}

export interface RespostaDaAnaliseDeUpgrade {
  /** When the inventory used arrived; null when the machine has none. */
  coletadoEm: string | null;
  analise: AnaliseDeUpgrade | null;
}
