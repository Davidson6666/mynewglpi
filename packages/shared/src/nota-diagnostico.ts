import type { Inventario } from './agente.js';

// The rest of the diagnostic (David, 2026-11-06: "tem que ter todos os pontos ruins nele"): processor, memory kind, disks, video, cooling,
// Windows and security. Every rule looks only at what the inventory already carries; a missing part (an older agent, a machine that does
// not report it) never costs points and never invents a reason. Points are small for what is a wear or an inconvenience and large for
// what puts the data or the machine at risk. `orcavel` says whether the suggestion is something to BUY or to do as a paid service (it
// goes into the upgrade quote) or only a setting to change (it does not).

type Perde = (
  codigo: string,
  pontos: number,
  texto: string,
  sugestao: string,
  orcavel?: boolean,
) => void;

const GB = 1024 ** 3;

/** How old a processor is: `muito_antigo` (2013 or before, or a low-end family of that time), `antigo` (the Windows 11 will not take it) or null. */
export type NivelDoProcessador = 'muito_antigo' | 'antigo' | null;

/** Reads the generation from the name Windows gives the processor. Anything not recognised is "not old": the rule never guesses. */
export function nivelDoProcessador(modelo: string | null | undefined): NivelDoProcessador {
  const m = (modelo ?? '')
    .toLowerCase()
    .replace(/\(r\)|\(tm\)|\(c\)/g, ' ')
    .replace(/\s*-\s*/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  if (!m) return null;

  // Intel Core i3/i5/i7/i9: the generation is in the model number.
  const core = /\bi[3579][ -]*(?:cpu )?(?:m )?(?:[a-z]+ )?-?(\d{3,5})([a-z]\d?)?\b/.exec(m);
  if (core && /\bcore\b/.test(m)) {
    const numero = core[1] ?? '';
    let geracao: number;
    if (numero.length === 3) geracao = 1;
    else if (numero.length === 5) geracao = Number(numero.slice(0, 2));
    else geracao = numero.startsWith('1') ? Number(numero.slice(0, 2)) : Number(numero[0]);
    if (geracao <= 4) return 'muito_antigo';
    if (geracao <= 7) return 'antigo';
    return null;
  }
  if (/\bcore 2\b|\bcore2\b/.test(m)) return 'muito_antigo';
  if (/\batom\b/.test(m)) return 'muito_antigo';
  if (/\b(pentium|celeron)\b/.test(m)) {
    if (/dual-core|pentium d\b|pentium 4\b|\b[ep]\d{4}\b|\bg\d{3}\b|\bg[1-3]\d{3}\b/.test(m))
      return 'muito_antigo';
    return null;
  }

  // AMD.
  if (
    /\bfx[ -]?\d|\ba(4|6|8|10|12)[ -]\d|\bphenom\b|\bsempron\b|\bturion\b|\be-?[12][ -]?\d{3,4}\b/.test(
      m,
    )
  )
    return 'muito_antigo';
  if (/\bathlon\b/.test(m) && !/silver|gold|\b3\d{3}[a-z]?\b|\b[2-9]\d{2}[ug]e?\b/.test(m))
    return 'muito_antigo';
  const ryzen = /\bryzen [3579] (?:pro )?(\d)\d{3}/.exec(m);
  if (ryzen && ryzen[1] === '1') return 'antigo';
  return null;
}

/** Old graphics cards: the generations of 2010 to 2013 and the low-end ones of the years after. */
const PLACA_ANTIGA = [
  /geforce\s+(gt|gts|gtx)?\s*[89]\d{3}\b/i, // 8000 and 9000 series
  /geforce\s+(gt|gts|gtx)\s*[2-6]\d{2}\b/i, // 200 to 600 series
  /geforce\s+gt\s*7\d{2}\b/i, // GT 710, 720, 730, 740
  /radeon\s+hd\s*[2-7]\d{3}\b/i,
];
const PLACA_SEM_DRIVER =
  /microsoft basic display|standard vga|adaptador de v[íi]deo b[áa]sico|basic render/i;

const MIN_HORAS_DO_DISCO = 35_000;
const TEMPERATURA_DO_DISCO = 60;
const ERROS_DE_DISCO = 20;
const TRAVAMENTOS = 10;
const DIAS_SEM_REINICIAR = 30;
const PROGRAMAS_NA_INICIALIZACAO = 12;
const DISCO_PEQUENO = 150 * GB;

export function regrasDeDiagnostico(inv: Inventario, perde: Perde): void {
  const hw = inv.hardware;
  const saude = inv.saude;
  const desktop = inv.maquina?.tipoEquipamento === 'desktop';

  // ----- processor -----
  const modelo = hw?.processador?.modelo ?? null;
  const nivel = nivelDoProcessador(modelo);
  const sugestaoCpu =
    'Trocar o processador (quase sempre junto com a placa-mãe e a memória) ou trocar a máquina.';
  if (nivel === 'muito_antigo') {
    perde(
      'processador_muito_antigo',
      15,
      `O processador é de uma geração muito antiga (${modelo}).`,
      sugestaoCpu,
    );
  } else if (nivel === 'antigo') {
    perde(
      'processador_antigo',
      8,
      `O processador é antigo e o Windows 11 não o aceita (${modelo}).`,
      sugestaoCpu,
    );
  } else if ((hw?.processador?.nucleos ?? 99) <= 2) {
    perde(
      'processador_poucos_nucleos',
      8,
      `O processador tem só ${hw?.processador?.nucleos} núcleos.`,
      sugestaoCpu,
    );
  }

  // ----- memory -----
  const modulos = hw?.memoriaModulos ?? [];
  const tipos = new Set(modulos.map((m) => (m.tipo ?? '').toUpperCase()));
  const sugestaoBase =
    'Trocar a base do computador (placa-mãe, processador e memória) ou trocar a máquina.';
  if (tipos.has('DDR2')) {
    perde('memoria_ddr2', 10, 'A memória é DDR2, de duas gerações atrás.', sugestaoBase);
  } else if (tipos.has('DDR3')) {
    perde('memoria_ddr3', 5, 'A memória é DDR3, de uma geração antiga.', sugestaoBase);
  }
  if (desktop && modulos.length === 1 && (hw?.memoriaTotalBytes ?? 0) >= 4 * GB) {
    perde(
      'memoria_um_pente',
      0,
      'Só há um pente de memória.',
      'Colocar dois pentes iguais (dual channel) deixa a máquina mais rápida.',
    );
  }
  if ((saude?.uso?.memoriaUsoPercent ?? 0) >= 90) {
    perde(
      'memoria_quase_cheia',
      0,
      `A memória estava com ${saude?.uso?.memoriaUsoPercent}% de uso na hora da leitura.`,
      'Aumentar a memória e conferir os programas que iniciam com o Windows.',
    );
  }

  // ----- disks -----
  const volumes = hw?.discos ?? [];
  const c = volumes.find((d) => /^c:/i.test(d.nome.trim()));
  const total = volumes.reduce((s, d) => s + d.tamanhoBytes, 0);
  if (c?.tipo === 'ssd' && total > 0 && total < DISCO_PEQUENO) {
    perde(
      'ssd_pequeno',
      5,
      `O SSD é pequeno (${Math.round(total / GB)} GB no total).`,
      'Trocar por um SSD maior (pelo menos 240 GB).',
    );
  }
  const fisicos = saude?.discos ?? [];
  const quentes = fisicos.filter(
    (d) => d.temperaturaC != null && d.temperaturaC >= TEMPERATURA_DO_DISCO,
  );
  if (quentes.length > 0) {
    perde(
      'disco_quente',
      5,
      `O HD/SSD ${quentes[0]?.nome} está a ${quentes[0]?.temperaturaC} °C.`,
      'Limpar o gabinete, conferir o cooler e a ventilação e avaliar a troca do HD/SSD.',
    );
  }
  const velhos = fisicos.filter(
    (d) => d.horasLigado != null && d.horasLigado >= MIN_HORAS_DO_DISCO,
  );
  if (velhos.length > 0) {
    perde(
      'disco_muitas_horas',
      5,
      `O HD/SSD ${velhos[0]?.nome} tem ${velhos[0]?.horasLigado?.toLocaleString('pt-BR')} horas ligado (mais de 4 anos direto).`,
      'Planejar a troca do HD/SSD e manter o backup em dia.',
    );
  }
  const erros = saude?.falhas30d?.errosDisco ?? 0;
  if (erros >= ERROS_DE_DISCO) {
    perde(
      'erros_de_disco',
      10,
      `O Windows registrou ${erros} erros de HD/SSD nos últimos 30 dias.`,
      'Fazer backup, testar o HD/SSD e o cabo, e trocar o HD/SSD se os erros continuarem.',
    );
  }

  // ----- video -----
  const placas = hw?.gpus ?? [];
  if (placas.some((g) => PLACA_SEM_DRIVER.test(g.modelo))) {
    perde(
      'video_sem_driver',
      10,
      'A placa de vídeo está com o driver básico da Microsoft (sem o driver do fabricante).',
      'Instalar o driver de vídeo do fabricante.',
      false,
    );
  } else if (placas.some((g) => PLACA_ANTIGA.some((r) => r.test(g.modelo)))) {
    perde(
      'video_antigo',
      5,
      'A placa de vídeo é de uma geração antiga.',
      'Trocar a placa de vídeo.',
    );
  }

  // ----- failures -----
  const travamentos = saude?.falhas30d?.travamentos ?? 0;
  if (travamentos >= TRAVAMENTOS) {
    perde(
      'travamentos',
      5,
      `Programas travaram ${travamentos} vezes nos últimos 30 dias.`,
      'Ver quais programas travam, atualizar ou reinstalar, e conferir memória e HD/SSD.',
      false,
    );
  }

  // ----- Windows and security -----
  const w = saude?.windows;
  if (w?.ativado === false) {
    perde(
      'windows_nao_ativado',
      10,
      'O Windows não está ativado.',
      'Ativar o Windows com uma licença original.',
    );
  }
  if (w?.firewallLigado === false) {
    perde(
      'firewall_desligado',
      10,
      'O firewall do Windows está desligado.',
      'Ligar o firewall do Windows.',
      false,
    );
  }
  const antivirus = (inv.sistema?.antivirus?.produtos ?? []).filter((p) => !/defender/i.test(p));
  if (antivirus.length >= 2) {
    perde(
      'varios_antivirus',
      5,
      `Há mais de um antivírus instalado (${antivirus.join(', ')}).`,
      'Deixar só um antivírus: dois brigam entre si e deixam a máquina lenta.',
      false,
    );
  }
  const dias = saude?.uso?.diasLigado ?? 0;
  if (dias >= DIAS_SEM_REINICIAR) {
    perde(
      'sem_reiniciar',
      3,
      `O computador está ligado há ${dias} dias sem reiniciar.`,
      'Reiniciar o computador.',
      false,
    );
  }
  if (w?.reinicioPendente === true) {
    perde(
      'reinicio_pendente',
      2,
      'O Windows está esperando um reinício.',
      'Reiniciar para concluir as atualizações.',
      false,
    );
  }
  const inicializacao = saude?.uso?.inicializacao ?? [];
  if (inicializacao.length > PROGRAMAS_NA_INICIALIZACAO) {
    perde(
      'muitos_na_inicializacao',
      3,
      `${inicializacao.length} programas iniciam junto com o Windows.`,
      'Tirar da inicialização o que não é necessário.',
      false,
    );
  }
  if (desktop && inv.rede?.conexao === 'wifi') {
    perde(
      'wifi_em_desktop',
      0,
      'O computador de mesa está ligado por Wi-Fi.',
      'Usar cabo de rede.',
      false,
    );
  }
}
