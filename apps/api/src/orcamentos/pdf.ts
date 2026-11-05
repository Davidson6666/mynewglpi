// The PDF of an upgrade quote, for the customer (2026-11-05). It carries ONLY what the quote holds: the customer, the number, the dates,
// the items (machine name and description), the values and the notes. Never the internal data of a machine (IP, current user,
// AnyDesk ID, serial): the quote does not hold them. Same technique as the report PDF: the built-in Helvetica (WinAnsi), no font file,
// no link, no script.
import { formatarCentavos, type Orcamento } from '@glpi/shared';
import PDFDocument from 'pdfkit';
import { textoParaPdf } from '../relatorios/pdf.js';

const MARGEM = 40;
const COR_TEXTO_SUAVE = '#555555';

function dataBr(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}

export function orcamentoParaPdf(
  o: Orcamento,
  opcoes: { comprimir?: boolean } = {},
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGEM,
    compress: opcoes.comprimir ?? true,
    info: { Title: `Orcamento ${o.numero}`, Author: 'Cybertec Informática', Producer: 'Cybertec' },
  });
  const pedacos: Buffer[] = [];
  const pronto = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (p: Buffer) => pedacos.push(p));
    doc.on('end', () => resolve(Buffer.concat(pedacos)));
    doc.on('error', reject);
  });

  const largura = doc.page.width - 2 * MARGEM;
  const t = (v: string) => textoParaPdf(v);

  doc
    .font('Helvetica-Bold')
    .fontSize(18)
    .text('Cybertec Informática', MARGEM, MARGEM, { width: largura });
  doc
    .font('Helvetica')
    .fontSize(12)
    .text(t(`Orçamento nº ${o.numero}`), { width: largura });
  doc.moveDown(0.5);
  doc.fontSize(10);
  doc.text(t(`Cliente: ${o.clienteNome}`), { width: largura });
  doc.text(t(`Data: ${dataBr(o.criadoEm)}    Válido até: ${dataBr(o.validadeAte)}`), {
    width: largura,
  });
  doc.moveDown(1);

  // Columns: machine, description, quantity, unit value, total.
  const col = {
    maquina: { x: MARGEM, w: 95 },
    descricao: { x: MARGEM + 100, w: largura - 100 - 190 },
    qtd: { x: MARGEM + largura - 185, w: 35 },
    unit: { x: MARGEM + largura - 145, w: 70 },
    total: { x: MARGEM + largura - 70, w: 70 },
  };
  const fimDaPagina = () => doc.page.height - MARGEM - 30;

  const cabecalho = () => {
    const y = doc.y;
    doc.font('Helvetica-Bold').fontSize(9);
    doc.text('Máquina', col.maquina.x, y, { width: col.maquina.w });
    doc.text(t('Descrição'), col.descricao.x, y, { width: col.descricao.w });
    doc.text('Qtd.', col.qtd.x, y, { width: col.qtd.w, align: 'right' });
    doc.text(t('Valor unit.'), col.unit.x, y, { width: col.unit.w, align: 'right' });
    doc.text('Total', col.total.x, y, { width: col.total.w, align: 'right' });
    const fim = doc.y + 2;
    doc
      .moveTo(MARGEM, fim)
      .lineTo(MARGEM + largura, fim)
      .strokeColor('#999999')
      .stroke();
    doc.y = fim + 4;
    doc.font('Helvetica').fontSize(9);
  };

  cabecalho();
  for (const item of o.itens) {
    const descricao = t(item.descricao);
    const maquina = t(item.maquinaNome ?? '—');
    const altura = Math.max(
      doc.heightOfString(descricao, { width: col.descricao.w }),
      doc.heightOfString(maquina, { width: col.maquina.w }),
    );
    if (doc.y + altura > fimDaPagina()) {
      doc.addPage();
      cabecalho();
    }
    const y = doc.y;
    doc.text(maquina, col.maquina.x, y, { width: col.maquina.w });
    doc.text(descricao, col.descricao.x, y, { width: col.descricao.w });
    doc.text(String(item.quantidade), col.qtd.x, y, { width: col.qtd.w, align: 'right' });
    doc.text(t(formatarCentavos(item.valorUnitarioCentavos)), col.unit.x, y, {
      width: col.unit.w,
      align: 'right',
    });
    doc.text(t(formatarCentavos(item.quantidade * item.valorUnitarioCentavos)), col.total.x, y, {
      width: col.total.w,
      align: 'right',
    });
    doc.y = y + altura + 4;
  }

  if (doc.y + 60 > fimDaPagina()) doc.addPage();
  doc.moveDown(0.5);
  doc
    .font('Helvetica-Bold')
    .fontSize(12)
    .text(t(`Total: ${formatarCentavos(o.totalCentavos)}`), MARGEM, doc.y, {
      width: largura,
      align: 'right',
    });
  if (o.observacoes) {
    doc.moveDown(1);
    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .text(t('Observações'), MARGEM, doc.y, { width: largura });
    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor(COR_TEXTO_SUAVE)
      .text(t(o.observacoes), { width: largura });
    doc.fillColor('black');
  }
  doc.end();
  return pronto;
}
