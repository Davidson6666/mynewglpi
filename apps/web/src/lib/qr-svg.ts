import qrcode from 'qrcode-generator';

/** Quiet zone around the code, in modules (the QR standard asks for 4). */
const MARGEM = 4;

export interface QrDesenhado {
  /** Side of the square, in modules, quiet zone included. */
  lado: number;
  /** One SVG path with every dark module as a 1x1 square. */
  caminho: string;
}

/**
 * Draws a QR code from a text, with no network and no `innerHTML`: the caller renders `caminho` in its own `<svg>`. Error correction
 * level M survives a scratched or dirty label on a machine case.
 */
export function desenharQr(texto: string): QrDesenhado {
  const qr = qrcode(0, 'M');
  qr.addData(texto, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  let caminho = '';
  for (let linha = 0; linha < n; linha++) {
    for (let coluna = 0; coluna < n; coluna++) {
      if (qr.isDark(linha, coluna)) caminho += `M${coluna + MARGEM} ${linha + MARGEM}h1v1h-1z`;
    }
  }
  return { lado: n + 2 * MARGEM, caminho };
}
