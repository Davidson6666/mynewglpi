import type { CelulaDoRelatorio, RelatorioGerado, SecaoDoRelatorio } from '@glpi/shared';
import PDFDocument from 'pdfkit';

// PDF of a report: the same title, period and sections as the screen and the CSV, drawn as plain tables. The built-in Helvetica font
// is used on purpose (no font file is read or embedded, nothing is fetched): it covers Portuguese accents (WinAnsi), and any other
// character becomes "?" instead of a broken glyph. The PDF carries only what the report holds, no link and no script.

const MARGEM = 40;
const TAMANHO_TEXTO = 8.5;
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
  const colunaL = largura / n;
  const textoL = colunaL - 2 * FOLGA_CELULA;
  const rodape = () => doc.page.height - MARGEM;

  const linha = (celulas: string[], negrito: boolean, fundo: boolean) => {
    doc.font(negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(TAMANHO_TEXTO);
    const altura =
      Math.max(...celulas.map((c) => doc.heightOfString(c, { width: textoL }))) + 2 * FOLGA_CELULA;
    if (doc.y + altura > rodape()) doc.addPage();
    const y = doc.y;
    if (fundo) doc.rect(MARGEM, y, largura, altura).fill('#eeeeee');
    doc.fillColor('#000000');
    celulas.forEach((c, i) => {
      doc.text(c, MARGEM + i * colunaL + FOLGA_CELULA, y + FOLGA_CELULA, {
        width: textoL,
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
  linha(
    s.colunas.map((c) => textoParaPdf(c.rotulo)),
    true,
    true,
  );
  if (s.linhas.length === 0) linha([textoParaPdf('Nenhum registro no período.')], false, false);
  for (const l of s.linhas) {
    linha(
      s.colunas.map((c) => textoParaPdf(l[c.chave] ?? null)),
      false,
      false,
    );
  }
  doc.moveDown(1);
}

/** The whole report as a PDF (A4; landscape when the tables have many columns). */
export function relatorioParaPdf(r: RelatorioGerado, opcoes: OpcoesDoPdf = {}): Promise<Buffer> {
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
  doc.text(`Período: ${r.periodo.de} a ${r.periodo.ate}`, { width: largura });
  if (r.cliente) doc.text(`Cliente: ${textoParaPdf(r.cliente)}`, { width: largura });
  if (r.nota) doc.text(textoParaPdf(r.nota), { width: largura });
  doc.moveDown(1);
  for (const s of r.secoes) tabela(doc, s);
  doc.end();
  return pronto;
}
