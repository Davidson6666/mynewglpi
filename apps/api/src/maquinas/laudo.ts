// The machine report (laudo), 2026-11-05; docs/superpowers/specs/2026-11-05-saude-e-reparos-design.md, block 3. A PDF for the team to hand to
// the customer: the score and its band, the summary of the machine, the health, the failures of the last 30 days and the suggestions in
// order of importance. Same rules as the quote PDF: it carries NOTHING that identifies a person or opens a door (no IP, MAC, user,
// AnyDesk ID, serial number, program list or startup list). Built-in Helvetica (WinAnsi), no font file, no link, no script.
import {
  ROTULO_FAIXA_NOTA,
  ROTULO_VEREDITO,
  formatarCentavos,
  notaDaMaquina,
  type AnaliseDeUpgrade,
  type Inventario,
  type NotaDaMaquina,
  type SaudeDaMaquina,
} from '@glpi/shared';
import PDFDocument from 'pdfkit';
import { textoParaPdf } from '../relatorios/pdf.js';

const GB = 1024 ** 3;

export interface LaudoDaMaquina {
  maquinaNome: string;
  clienteNome: string;
  geradoEm: string;
  coletadoEm: string;
  resumo: {
    fabricante: string | null;
    modelo: string | null;
    tipoEquipamento: string | null;
    processador: string | null;
    memoriaGb: number | null;
    discos: { nome: string; tipo: string; tamanhoGb: number; livreGb: number | null }[];
    sistema: string | null;
    antivirus: string | null;
    /** Desktop, Notebook or null. */
    tipo: string | null;
    placaMae: string | null;
    /** The socket read from the BIOS, or the one of the platform deduced from the processor. */
    socket: string | null;
    /** Slots, free ones, soldered and the most the board (or the platform) takes. */
    memoriaDetalhe: string | null;
    /** One line per monitor: maker, model or product code, size, resolution and the kind of input. */
    monitores: string[];
  };
  nota: NotaDaMaquina;
  /** The health without the list of startup programs. */
  saude: SaudeDaMaquina | null;
  /** The upgrade or replace analysis (2026-11-15), when it could be worked out. */
  analise: AnaliseDeUpgrade | null;
}

/** Builds what the report says from the latest inventory, keeping out everything internal. */
export function montarLaudo(e: {
  maquinaNome: string;
  clienteNome: string;
  inventario: Inventario;
  coletadoEm: Date;
  geradoEm: Date;
  analise?: AnaliseDeUpgrade | null;
}): LaudoDaMaquina {
  const inv = e.inventario;
  const nota = notaDaMaquina(inv, e.geradoEm) ?? {
    nota: 0,
    faixa: 'cuidado' as const,
    motivos: [],
    semInformacao: [],
  };
  const motivos = [...nota.motivos].sort((a, b) => b.pontos - a.pontos);
  const saude = inv.saude
    ? { ...inv.saude, ...(inv.saude.uso ? { uso: { ...inv.saude.uso, inicializacao: [] } } : {}) }
    : null;
  return {
    maquinaNome: e.maquinaNome,
    clienteNome: e.clienteNome,
    geradoEm: e.geradoEm.toISOString(),
    coletadoEm: e.coletadoEm.toISOString(),
    resumo: {
      fabricante: inv.maquina.fabricante,
      modelo: inv.maquina.modelo,
      tipoEquipamento: inv.maquina.tipoEquipamento ?? null,
      processador: inv.hardware.processador.modelo,
      memoriaGb: inv.hardware.memoriaTotalBytes
        ? Math.round(inv.hardware.memoriaTotalBytes / GB)
        : null,
      discos: inv.hardware.discos.map((d) => ({
        nome: d.nome,
        tipo: d.tipo,
        tamanhoGb: Math.round(d.tamanhoBytes / GB),
        livreGb: d.livreBytes === null ? null : Math.round(d.livreBytes / GB),
      })),
      sistema: [inv.sistema.nome, inv.sistema.versao].filter(Boolean).join(' ') || null,
      antivirus: inv.sistema.antivirus?.produtos.join(', ') || null,
      tipo:
        inv.maquina.tipoEquipamento === 'notebook'
          ? 'Notebook'
          : inv.maquina.tipoEquipamento === 'desktop'
            ? 'Desktop'
            : null,
      placaMae:
        [inv.hardware.placaMae?.fabricante, inv.hardware.placaMae?.modelo]
          .filter(Boolean)
          .join(' ') || null,
      socket: e.analise?.processador.socket ?? null,
      memoriaDetalhe: detalheDaMemoria(e.analise ?? null),
      monitores: (inv.hardware.monitores ?? []).map(linhaDoMonitor),
    },
    nota: { ...nota, motivos },
    saude,
    analise: e.analise ?? null,
  };
}

const MARGEM = 40;
const COR_SUAVE = '#555555';
const COR_FAIXA = { bom: '#1a7f37', atencao: '#9a6700', cuidado: '#cf222e' } as const;

function dataBr(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}

function detalheDaMemoria(a: AnaliseDeUpgrade | null): string | null {
  if (!a) return null;
  const partes: string[] = [];
  if (a.memoria.valor) partes.push(a.memoria.valor);
  if (a.arranjo) {
    partes.push(
      `${a.arranjo.slots} ${a.arranjo.slots === 1 ? 'slot' : 'slots'}, ${a.arranjo.livres} ${a.arranjo.livres === 1 ? 'livre' : 'livres'}`,
    );
    if (a.arranjo.soldada) partes.push('parte soldada na placa');
    if (a.arranjo.maximoBytes)
      partes.push(`a placa aceita até ${Math.floor(a.arranjo.maximoBytes / GB)} GB`);
  } else if (a.memoriaMaximaDaPlataformaGb) {
    partes.push(`a plataforma aceita até ${a.memoriaMaximaDaPlataformaGb} GB`);
  }
  return partes.length ? partes.join(', ') : null;
}

function linhaDoMonitor(m: {
  fabricante: string | null;
  modelo: string | null;
  polegadas: number | null;
  larguraPx: number | null;
  alturaPx: number | null;
  codigoProduto?: string | null;
  entrada?: string | null;
}): string {
  const nome = [m.fabricante, m.modelo ?? (m.codigoProduto ? `código ${m.codigoProduto}` : null)]
    .filter(Boolean)
    .join(' ');
  return [
    nome || 'Monitor sem identificação',
    m.polegadas !== null ? `${String(m.polegadas).replace('.', ',')} polegadas` : null,
    m.larguraPx && m.alturaPx ? `${m.larguraPx} x ${m.alturaPx}` : null,
    m.entrada === 'analogica'
      ? 'cabo VGA (analógico)'
      : m.entrada === 'digital'
        ? 'entrada digital'
        : null,
  ]
    .filter(Boolean)
    .join(', ');
}

function linhasDaSaude(s: SaudeDaMaquina): string[] {
  const l: string[] = [];
  const simNao = (v: boolean | null | undefined, sim: string, nao: string) =>
    v === null || v === undefined ? null : v ? sim : nao;
  for (const d of s.discos ?? []) {
    const estado =
      d.falhaPrevista === true
        ? 'avisa que vai falhar'
        : d.falhaPrevista === false
          ? 'sem sinal de falha'
          : 'não informa falha';
    const extra = [
      d.desgastePercent !== null ? `${d.desgastePercent}% da vida usada` : null,
      d.temperaturaC !== null ? `${d.temperaturaC} °C` : null,
      d.horasLigado !== null ? `${d.horasLigado.toLocaleString('pt-BR')} h ligado` : null,
    ].filter(Boolean);
    l.push(`HD/SSD ${d.nome}: ${estado}${extra.length ? ` (${extra.join(', ')})` : ''}`);
  }
  if (s.bateria && s.bateria.capacidadeProjetoMWh > 0) {
    const desgaste = Math.max(
      0,
      Math.round((1 - s.bateria.capacidadeAtualMWh / s.bateria.capacidadeProjetoMWh) * 100),
    );
    l.push(
      `Bateria: ${desgaste}% de desgaste${s.bateria.ciclos !== null ? `, ${s.bateria.ciclos} ciclos` : ''}`,
    );
  }
  if (s.falhas30d) {
    const f = s.falhas30d;
    l.push(
      `Últimos 30 dias: ${f.telasAzuis} telas azuis, ${f.desligamentosInesperados} desligamentos inesperados, ${f.errosDisco} erros de HD/SSD, ${f.travamentos} programas que travaram`,
    );
  }
  if (s.windows) {
    const w = s.windows;
    if (w.ultimaAtualizacao)
      l.push(`Última atualização do Windows: ${dataBr(w.ultimaAtualizacao)}`);
    const itens = [
      simNao(w.ativado, 'Windows ativado', 'Windows não ativado'),
      simNao(w.firewallLigado, 'firewall ligado', 'firewall desligado'),
      simNao(w.reinicioPendente, 'reinício pendente', 'sem reinício pendente'),
      w.bitlocker ? `BitLocker ${w.bitlocker}` : null,
    ].filter(Boolean);
    if (itens.length) l.push(itens.join(', '));
  }
  if (s.win11) {
    const falta = [
      s.win11.tpm2 === false && 'TPM 2.0',
      s.win11.uefi === false && 'UEFI',
      s.win11.secureBoot === false && 'Secure Boot',
    ].filter(Boolean);
    if (falta.length) l.push(`Windows 11: não atende (falta ${falta.join(', ')})`);
    else if (s.win11.tpm2 && s.win11.uefi && s.win11.secureBoot)
      l.push('Windows 11: atende aos requisitos');
  }
  if (s.uso) {
    const itens = [
      s.uso.diasLigado !== null ? `ligada há ${s.uso.diasLigado} dia(s) sem reiniciar` : null,
      s.uso.memoriaUsoPercent !== null ? `${s.uso.memoriaUsoPercent}% da memória em uso` : null,
    ].filter(Boolean);
    if (itens.length) l.push(`Uso: ${itens.join(', ')}`);
  }
  return l;
}

export function laudoParaPdf(
  l: LaudoDaMaquina,
  opcoes: { comprimir?: boolean } = {},
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGEM,
    compress: opcoes.comprimir ?? true,
    info: { Title: 'Laudo da maquina', Author: 'Cybertec Informática', Producer: 'Cybertec' },
  });
  const pedacos: Buffer[] = [];
  const pronto = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (p: Buffer) => pedacos.push(p));
    doc.on('end', () => resolve(Buffer.concat(pedacos)));
    doc.on('error', reject);
  });
  const largura = doc.page.width - 2 * MARGEM;
  const t = (v: string) => textoParaPdf(v);
  const fim = () => doc.page.height - MARGEM - 20;
  const espaco = (altura: number) => {
    if (doc.y + altura > fim()) doc.addPage();
  };
  const titulo = (texto: string) => {
    espaco(40);
    doc.moveDown(0.8);
    doc
      .font('Helvetica-Bold')
      .fontSize(12)
      .fillColor('black')
      .text(t(texto), MARGEM, doc.y, { width: largura });
    doc.moveDown(0.3);
  };
  const linha = (texto: string, opcoesTexto: { suave?: boolean } = {}) => {
    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor(opcoesTexto.suave ? COR_SUAVE : 'black');
    espaco(doc.heightOfString(t(texto), { width: largura }) + 4);
    doc.text(t(texto), MARGEM, doc.y, { width: largura });
    doc.fillColor('black');
  };

  doc
    .font('Helvetica-Bold')
    .fontSize(18)
    .text('Cybertec Informática', MARGEM, MARGEM, { width: largura });
  doc.font('Helvetica').fontSize(12).text(t('Laudo da máquina'), { width: largura });
  doc.moveDown(0.5);
  doc.fontSize(10);
  doc.text(t(`Cliente: ${l.clienteNome}`), { width: largura });
  doc.text(t(`Máquina: ${l.maquinaNome}`), { width: largura });
  doc.text(t(`Laudo de ${dataBr(l.geradoEm)}, com os dados lidos em ${dataBr(l.coletadoEm)}`), {
    width: largura,
  });

  doc.moveDown(1);
  doc
    .font('Helvetica-Bold')
    .fontSize(28)
    .fillColor(COR_FAIXA[l.nota.faixa])
    .text(t(`${l.nota.nota} / 100`), MARGEM, doc.y, { width: largura, continued: true })
    .fontSize(14)
    .text(t(`   ${ROTULO_FAIXA_NOTA[l.nota.faixa]}`), { width: largura });
  doc.fillColor('black');

  titulo('Resumo da máquina');
  const r = l.resumo;
  const resumo = [
    ['Tipo', r.tipo],
    ['Equipamento', [r.fabricante, r.modelo].filter(Boolean).join(' ') || null],
    ['Placa-mãe', r.placaMae],
    ['Processador', r.processador],
    ['Socket do processador', r.socket],
    [
      'Memória',
      r.memoriaGb !== null
        ? `${r.memoriaGb} GB${r.memoriaDetalhe ? ` (${r.memoriaDetalhe})` : ''}`
        : r.memoriaDetalhe,
    ],
    ['Sistema', r.sistema],
    ['Antivírus', r.antivirus],
  ] as const;
  for (const [rotulo, valor] of resumo) if (valor) linha(`${rotulo}: ${valor}`);
  r.monitores.forEach((m, i) => linha(`Monitor${r.monitores.length > 1 ? ` ${i + 1}` : ''}: ${m}`));
  for (const d of r.discos) {
    linha(
      `HD/SSD ${d.nome}: ${d.tipo.toUpperCase()}, ${d.tamanhoGb} GB${d.livreGb !== null ? `, ${d.livreGb} GB livres` : ''}`,
    );
  }

  const saude = l.saude ? linhasDaSaude(l.saude) : [];
  if (saude.length > 0) {
    titulo('Saúde');
    for (const s of saude) linha(s);
  }

  if (l.analise) {
    // For the customer: the verdict, what to do and about how much it costs. What is for the technician (what to check on site, what the
    // inventory lacks) stays out of the paper.
    const an = l.analise;
    titulo('Análise de upgrade');
    doc.font('Helvetica-Bold').fontSize(11).fillColor('black');
    espaco(24);
    doc.text(t(ROTULO_VEREDITO[an.veredito]), MARGEM, doc.y, { width: largura });
    linha(an.resumo);
    const recs = an.recomendacoes.filter((x) => x.prioridade > 0);
    recs.forEach((x, i) => {
      espaco(48);
      doc.moveDown(0.3);
      doc.font('Helvetica-Bold').fontSize(10).fillColor('black');
      doc.text(t(`${i + 1}. ${x.titulo}`), MARGEM, doc.y, { width: largura });
      linha(x.porque, { suave: true });
      if (x.custo) {
        linha(
          `Valor aproximado: ${formatarCentavos(x.custo.medianoCentavos)} (de ${formatarCentavos(x.custo.minimoCentavos)} a ${formatarCentavos(x.custo.maximoCentavos)}, pesquisa de ${dataBr(x.custo.atualizadoEm)})`,
        );
      }
    });
    doc.moveDown(0.4);
    linha(
      'Os valores são uma estimativa para orientar a decisão. Confirmamos o modelo e o preço no local antes de qualquer compra.',
      { suave: true },
    );
  }

  titulo('Sugestões, da mais importante para a menos');
  if (l.nota.motivos.length === 0) {
    linha('Nada a corrigir: a máquina está em bom estado.');
  }
  l.nota.motivos.forEach((m, i) => {
    espaco(36);
    doc.font('Helvetica-Bold').fontSize(10).fillColor('black');
    doc.text(t(`${i + 1}. ${m.texto}`), MARGEM, doc.y, { width: largura });
    linha(`Sugestão: ${m.sugestao}`, { suave: true });
    doc.moveDown(0.3);
  });
  if (l.nota.semInformacao.length > 0) {
    doc.moveDown(0.5);
    linha('Itens que o agente ainda não conseguiu avaliar não entram na nota.', { suave: true });
  }
  doc.end();
  return pronto;
}
