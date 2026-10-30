// A small zip writer that works in a stream (no library). It takes files that are ALREADY gzip (how the msinfo32 files are stored),
// expands each one in a stream, counts its CRC-32 and size on the way, and writes it into the zip compressed with deflate. The sizes
// of an entry are written AFTER its data (data descriptor, flag bit 3), so nothing is kept in memory but the chunk in hand. Names are
// UTF-8 (flag bit 11). Zip64 is not written: the callers keep the whole zip under 4 GiB.
import { Readable, Transform, pipeline } from 'node:stream';
import { createDeflateRaw, createGunzip } from 'node:zlib';

const TABELA = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 of `dados`, continuing from `anterior` (0 to start). */
export function crc32(dados: Buffer, anterior = 0): number {
  let c = (anterior ^ 0xffffffff) >>> 0;
  for (let i = 0; i < dados.length; i++) c = (TABELA[(c ^ dados[i]!) & 0xff]! ^ (c >>> 8)) >>> 0;
  return (c ^ 0xffffffff) >>> 0;
}

export interface EntradaDoZip {
  nome: string;
  data: Date;
  /** The gzip of the file; read only when the entry's turn comes. */
  gz: () => Promise<Buffer>;
}

export class ErroZip extends Error {}

const TETO_DO_ZIP = 0xf0000000; // under 4 GiB with room for the central directory

function horaDos(d: Date): { hora: number; dia: number } {
  return {
    hora: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
    dia:
      (Math.max(d.getUTCFullYear() - 1980, 0) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}

function cabecalhoLocal(nome: Buffer, hora: number, dia: number): Buffer {
  const b = Buffer.alloc(30);
  b.writeUInt32LE(0x04034b50, 0);
  b.writeUInt16LE(20, 4); // version needed
  b.writeUInt16LE(0x0808, 6); // data descriptor + UTF-8 names
  b.writeUInt16LE(8, 8); // deflate
  b.writeUInt16LE(hora, 10);
  b.writeUInt16LE(dia, 12);
  // crc and sizes stay 0: they come after the data
  b.writeUInt16LE(nome.length, 26);
  return Buffer.concat([b, nome]);
}

/**
 * Writes the zip chunk by chunk. `limiteBruto` is the most any ONE file may expand to; going over it, or going over the size of a
 * zip this writer can describe, stops the stream with an error (the caller has already checked the sizes it knows).
 */
export async function* zipDeGzips(
  entradas: EntradaDoZip[],
  limiteBruto: number,
): AsyncGenerator<Buffer> {
  let deslocamento = 0;
  const central: Buffer[] = [];
  for (const e of entradas) {
    const nome = Buffer.from(e.nome, 'utf8');
    const { hora, dia } = horaDos(e.data);
    const inicio = deslocamento;
    const cabecalho = cabecalhoLocal(nome, hora, dia);
    deslocamento += cabecalho.length;
    yield cabecalho;

    let crc = 0;
    let bruto = 0;
    const medir = new Transform({
      transform(parte: Buffer, _enc, feito) {
        bruto += parte.length;
        if (bruto > limiteBruto) return feito(new ErroZip('arquivo grande demais'));
        crc = crc32(parte, crc);
        feito(null, parte);
      },
    });
    const gz = await e.gz();
    const comprimido = pipeline(
      Readable.from([gz]),
      createGunzip(),
      medir,
      createDeflateRaw(),
      () => undefined,
    );
    let tamComprimido = 0;
    for await (const parte of comprimido as AsyncIterable<Buffer>) {
      tamComprimido += parte.length;
      deslocamento += parte.length;
      if (deslocamento > TETO_DO_ZIP) throw new ErroZip('zip grande demais');
      yield parte;
    }

    const descritor = Buffer.alloc(16);
    descritor.writeUInt32LE(0x08074b50, 0);
    descritor.writeUInt32LE(crc, 4);
    descritor.writeUInt32LE(tamComprimido, 8);
    descritor.writeUInt32LE(bruto, 12);
    deslocamento += descritor.length;
    yield descritor;

    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4); // version made by
    c.writeUInt16LE(20, 6); // version needed
    c.writeUInt16LE(0x0808, 8);
    c.writeUInt16LE(8, 10);
    c.writeUInt16LE(hora, 12);
    c.writeUInt16LE(dia, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(tamComprimido, 20);
    c.writeUInt32LE(bruto, 24);
    c.writeUInt16LE(nome.length, 28);
    c.writeUInt32LE(inicio, 42);
    central.push(Buffer.concat([c, nome]));
  }

  const tamCentral = central.reduce((n, b) => n + b.length, 0);
  for (const c of central) yield c;
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(central.length, 8);
  fim.writeUInt16LE(central.length, 10);
  fim.writeUInt32LE(tamCentral, 12);
  fim.writeUInt32LE(deslocamento, 16);
  yield fim;
}
