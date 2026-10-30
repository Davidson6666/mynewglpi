import type { CelulaDoRelatorio, RelatorioGerado, SecaoDoRelatorio } from '@glpi/shared';
import PDFDocument from 'pdfkit';
import { periodoEmTexto } from './csv.js';

// PDF of a report: the same title, period and sections as the screen and the CSV, drawn as plain tables. The built-in Helvetica font
// is used on purpose (no font file is read or embedded, nothing is fetched): it covers Portuguese accents (WinAnsi), and any other
// character becomes "?" instead of a broken glyph. The PDF carries only what the report holds, no link and no script.

const MARGEM = 40;
const TAMANHO_TEXTO = 8.5;
const TAMANHO_TEXTO_PEQUENO = 7;
const LIMITE_COLUNAS_LETRA_NORMAL = 8;
const FOLGA_CELULA = 3;
const LIMITE_COLUNAS_RETRATO = 5;

// Characters of WinAnsi outside Latin-1 that Portuguese text may use (dashes, curly quotes, bullet, ellipsis, euro).
const EXTRAS_WINANSI = new Set([
  0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2026, 0x20ac,
]);

/** Text the built-in font can draw: controls dropped, anything outside WinAnsi replaced by "?". */
export function textoParaPdf(valor: CelulaDoRelatorio | undefined): string {
  if (valor === null || valor === undefined) return '';
  let saida = '';
  for (const c of String(valor).replace(/\r\n?/g, '\n')) {
    const cp = c.codePointAt(0) ?? 0;
    if (c === '\n') saida += c;
    else if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) continue;
    else saida += cp <= 0xff || EXTRAS_WINANSI.has(cp) ? c : '?';
  }
  return saida;
}

export interface OpcoesDoPdf {
  /** Streams are compressed by default; tests turn it off to read the text back. */
  comprimir?: boolean;
}

function tabela(doc: PDFKit.PDFDocument, s: SecaoDoRelatorio): void {
  const largura = doc.page.width - 2 * MARGEM;
  const n = s.colunas.length;
  if (n === 0) return;
  // Columns share the width by their weight (1 when none); many columns get a smaller letter so the cells stay readable.
  const soma = s.colunas.reduce((t, c) => t + (c.peso ?? 1), 0);
  const larguras = s.colunas.map((c) => (largura * (c.peso ?? 1)) / soma);
  const inicios = larguras.map((_, i) => MARGEM + larguras.slice(0, i).reduce((t, l) => t + l, 0));
  const tamanho = n > LIMITE_COLUNAS_LETRA_NORMAL ? TAMANHO_TEXTO_PEQUENO : TAMANHO_TEXTO;
  const rodape = () => doc.page.height - MARGEM;
  const rotulos = s.colunas.map((c) => textoParaPdf(c.rotulo));

  const linha = (celulas: string[], negrito: boolean, fundo: boolean, repetirCabecalho = false) => {
    doc.font(negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(tamanho);
    const altura =
      Math.max(
        ...celulas.map((c, i) =>
          doc.heightOfString(c, { width: (larguras[i] ?? 0) - 2 * FOLGA_CELULA }),
        ),
      ) +
      2 * FOLGA_CELULA;
    if (doc.y + altura > rodape()) {
      doc.addPage();
      // A long table keeps its header on every page.
      if (repetirCabecalho) linha(rotulos, true, true);
      doc.font(negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(tamanho);
    }
    const y = doc.y;
    if (fundo) doc.rect(MARGEM, y, largura, altura).fill('#eeeeee');
    doc.fillColor('#000000');
    celulas.forEach((c, i) => {
      doc.text(c, (inicios[i] ?? MARGEM) + FOLGA_CELULA, y + FOLGA_CELULA, {
        width: (larguras[i] ?? 0) - 2 * FOLGA_CELULA,
        lineBreak: true,
      });
    });
    doc
      .moveTo(MARGEM, y + altura)
      .lineTo(MARGEM + largura, y + altura)
      .lineWidth(0.4)
      .strokeColor('#bbbbbb')
      .stroke();
    doc.x = MARGEM;
    doc.y = y + altura;
  };

  if (doc.y + 60 > rodape()) doc.addPage();
  doc.font('Helvetica-Bold').fontSize(11).fillColor('#000000');
  doc.text(textoParaPdf(s.titulo), MARGEM, doc.y, { width: largura });
  doc.moveDown(0.3);
  linha(rotulos, true, true);
  if (s.linhas.length === 0) linha([textoParaPdf('Nenhum registro.')], false, false);
  for (const l of s.linhas) {
    linha(
      s.colunas.map((c) => textoParaPdf(l[c.chave] ?? null)),
      false,
      false,
      true,
    );
  }
  doc.moveDown(1);
}

/** The whole report as a PDF (A4; landscape when the tables have many columns). */
export function relatorioParaPdf(
  completo: RelatorioGerado,
  opcoes: OpcoesDoPdf = {},
): Promise<Buffer> {
  // The columns meant only for the spreadsheet (CSV) are not in the PDF: a page is for reading.
  const r: RelatorioGerado = {
    ...completo,
    secoes: completo.secoes.map((s) => ({
      ...s,
      colunas: s.colunas.filter((c) => c.destino !== 'csv'),
    })),
  };
  const larga = r.secoes.some((s) => s.colunas.length > LIMITE_COLUNAS_RETRATO);
  const doc = new PDFDocument({
    size: 'A4',
    layout: larga ? 'landscape' : 'portrait',
    margin: MARGEM,
    compress: opcoes.comprimir ?? true,
    info: { Title: textoParaPdf(r.titulo), Author: 'Cybertec Informática', Producer: 'Cybertec' },
  });
  const pedacos: Buffer[] = [];
  const pronto = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (p: Buffer) => pedacos.push(p));
    doc.on('end', () => resolve(Buffer.concat(pedacos)));
    doc.on('error', reject);
  });

  const largura = doc.page.width - 2 * MARGEM;
  doc
    .font('Helvetica-Bold')
    .fontSize(16)
    .text(textoParaPdf(r.titulo), MARGEM, MARGEM, { width: largura });
  doc.font('Helvetica').fontSize(10);
  doc.text(periodoEmTexto(r), { width: largura });
  if (r.cliente) doc.text(`Cliente: ${textoParaPdf(r.cliente)}`, { width: largura });
  if (r.nota) doc.text(textoParaPdf(r.nota), { width: largura });
  doc.moveDown(1);
  for (const s of r.secoes) tabela(doc, s);
  doc.end();
  return pronto;
}
