// Builds small, valid PDFs (with a correct cross-reference table) for the attachment tests.
// Only fictitious content.
import { deflateSync } from 'node:zlib';

export type Objeto = string | { dict: string; stream: Buffer | string };

/**
 * Objects are numbered from 1 in order. Object 1 must be the catalog. `trailer` adds entries
 * to the trailer dictionary (e.g. `/Info 5 0 R`).
 */
export function montarPdf(objetos: Objeto[], trailer = ''): Buffer {
  const partes: Buffer[] = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let pos = partes[0]!.length;
  const offsets: number[] = [];
  objetos.forEach((o, i) => {
    offsets.push(pos);
    let b: Buffer;
    if (typeof o === 'string') {
      b = Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`, 'latin1');
    } else {
      const corpo = typeof o.stream === 'string' ? Buffer.from(o.stream, 'latin1') : o.stream;
      b = Buffer.concat([
        Buffer.from(`${i + 1} 0 obj\n<< ${o.dict} /Length ${corpo.length} >>\nstream\n`, 'latin1'),
        corpo,
        Buffer.from('\nendstream\nendobj\n', 'latin1'),
      ]);
    }
    partes.push(b);
    pos += b.length;
  });
  const xref = [
    'xref',
    `0 ${objetos.length + 1}`,
    '0000000000 65535 f ',
    ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${objetos.length + 1} /Root 1 0 R ${trailer} >>`,
    'startxref',
    String(pos),
    '%%EOF',
    '',
  ].join('\n');
  partes.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(partes);
}

/** Catalog + one empty page: objects 1 to 3. */
export const BASE: Objeto[] = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
];

/** An object stream holding the given objects (numbers are fictitious, offsets real). */
export function objStm(
  objetos: string[],
  filtro: 'FlateDecode' | 'LZWDecode' = 'FlateDecode',
): Objeto {
  let cabecalho = '';
  let corpo = '';
  objetos.forEach((o, i) => {
    cabecalho += `${100 + i} ${corpo.length} `;
    corpo += `${o}\n`;
  });
  const dados = Buffer.from(cabecalho + corpo, 'latin1');
  return {
    dict: `/Type /ObjStm /N ${objetos.length} /First ${cabecalho.length} /Filter /${filtro}`,
    stream: filtro === 'FlateDecode' ? deflateSync(dados) : dados,
  };
}
