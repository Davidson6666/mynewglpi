// PDF structure check and metadata removal, written in-house (docs/etapa-4.md: pdf-lib is
// unmaintained and is not installed). Approved scope, decided by David on 2026-10-16:
// a PDF is refused, with the reason recorded, when it is encrypted, has JavaScript,
// dangerous automatic actions, embedded files, forms, or content that cannot be inspected.
//
// How it works:
// - Every dictionary is inspected: the plain parts of the file and the content of object
//   streams (/ObjStm, inflated with a size cap). Stream bodies of pages and images are not
//   scanned (they are binary data, not dictionaries).
// - Names are normalized (#xx escapes) before matching, so /J#53 is still /JS.
// - Metadata is removed IN PLACE, keeping the byte length, so cross-reference offsets stay
//   valid: Info dictionary strings are overwritten with blanks and XMP metadata streams with
//   spaces. Metadata that cannot be overwritten that way (inside a compressed stream) makes
//   the file be refused instead of stored with metadata.
import { inflateSync } from 'node:zlib';

export const MOTIVOS_RECUSA_PDF = [
  'pdf_criptografado',
  'pdf_javascript',
  'pdf_acao_automatica',
  'pdf_arquivo_embutido',
  'pdf_formulario',
  'pdf_nao_inspecionavel',
  'pdf_metadados',
] as const;
export type MotivoRecusaPdf = (typeof MOTIVOS_RECUSA_PDF)[number];

export type ResultadoPdf = { ok: true; pdf: Buffer } | { ok: false; motivo: MotivoRecusaPdf };

/** Forbidden names and the reason recorded for each. Checked in this order. */
const PROIBIDOS: readonly [MotivoRecusaPdf, readonly string[]][] = [
  ['pdf_criptografado', ['Encrypt']],
  ['pdf_javascript', ['JS', 'JavaScript']],
  [
    'pdf_acao_automatica',
    ['AA', 'Launch', 'SubmitForm', 'ImportData', 'GoToR', 'GoToE', 'RichMedia', 'RichMediaExecute'],
  ],
  ['pdf_arquivo_embutido', ['EmbeddedFile', 'EmbeddedFiles', 'FileAttachment']],
  ['pdf_formulario', ['AcroForm', 'XFA']],
];

/** Upper bound for inflated object streams, against decompression bombs. */
const MAX_INFLADO = 50 * 1024 * 1024;

interface Stream {
  dict: string;
  inicio: number;
  fim: number;
}

const NOME = /\/[^\s/<>[\]()%{}]+/g;

function normalizarNome(n: string): string {
  return n
    .slice(1)
    .replace(/#([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

function nomes(texto: string): Set<string> {
  const r = new Set<string>();
  for (const m of texto.matchAll(NOME)) r.add(normalizarNome(m[0]));
  return r;
}

const temNome = (dict: string, nome: string) => nomes(dict).has(nome);

/** Finds every `<< ... >> stream ... endstream` body and the dictionary before it. */
function acharStreams(texto: string): Stream[] {
  const r: Stream[] = [];
  const re = />>\s*stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(texto))) {
    const inicio = m.index + m[0].length;
    const fim = texto.indexOf('endstream', inicio);
    if (fim < 0) break;
    const antes = texto.slice(Math.max(0, m.index - 8192), m.index + 2);
    const cabecalhos = [...antes.matchAll(/\d+\s+\d+\s+obj\b/g)];
    const ultimo = cabecalhos.at(-1);
    const dict = ultimo ? antes.slice((ultimo.index ?? 0) + ultimo[0].length) : antes;
    r.push({ dict, inicio, fim });
    re.lastIndex = fim + 'endstream'.length;
  }
  return r;
}

/** Overwrites the content of literal and hex strings in [inicio, fim) with blanks. */
function apagarStrings(buf: Buffer, inicio: number, fim: number): void {
  let i = inicio;
  while (i < fim) {
    const c = buf[i];
    if (c === 0x28 /* ( */) {
      let nivel = 1;
      i++;
      while (i < fim && nivel > 0) {
        const d = buf[i];
        if (d === 0x5c /* \ */) {
          buf[i] = 0x20;
          if (i + 1 < fim) buf[i + 1] = 0x20;
          i += 2;
          continue;
        }
        if (d === 0x28) nivel++;
        else if (d === 0x29) nivel--;
        if (nivel > 0) buf[i] = 0x20;
        i++;
      }
    } else if (c === 0x3c /* < */ && buf[i + 1] !== 0x3c) {
      i++;
      while (i < fim && buf[i] !== 0x3e /* > */) {
        if (/[0-9A-Fa-f]/.test(String.fromCharCode(buf[i] ?? 0))) buf[i] = 0x30; // '0'
        i++;
      }
      i++;
    } else if (c === 0x3c && buf[i + 1] === 0x3c) {
      i += 2;
    } else {
      i++;
    }
  }
}

/** Locates `N G obj ... endobj` in the plain (non-stream) text. */
function acharObjeto(plano: string, num: string, ger: string): [number, number] | null {
  const re = new RegExp(`(?:^|[^0-9])${num}\\s+${ger}\\s+obj\\b`, 'g');
  let ultimo: [number, number] | null = null;
  for (const m of plano.matchAll(re)) {
    const inicio = (m.index ?? 0) + m[0].length;
    const fim = plano.indexOf('endobj', inicio);
    if (fim > 0) ultimo = [inicio, fim];
  }
  return ultimo;
}

export function verificarPdf(entrada: Buffer): ResultadoPdf {
  const buf = Buffer.from(entrada);
  const texto = buf.toString('latin1');
  const streams = acharStreams(texto);

  // Plain view: stream bodies blanked, so binary data never matches a name.
  const plano = Buffer.from(texto, 'latin1');
  for (const s of streams) plano.fill(0x20, s.inicio, s.fim);
  const planoTexto = plano.toString('latin1');

  // Dictionaries hidden in object streams.
  const corpus = [planoTexto];
  let inflado = 0;
  for (const s of streams) {
    if (!temNome(s.dict, 'ObjStm')) continue;
    const filtros = [...nomes(s.dict)].filter((n) => n.endsWith('Decode'));
    if (filtros.length > 1 || (filtros.length === 1 && filtros[0] !== 'FlateDecode')) {
      return { ok: false, motivo: 'pdf_nao_inspecionavel' };
    }
    if (/\/Predictor\s+([2-9]|1\d)/.test(s.dict))
      return { ok: false, motivo: 'pdf_nao_inspecionavel' };
    let corpo = buf.subarray(s.inicio, s.fim);
    // The EOL before "endstream" is not part of the data.
    while (corpo.length && (corpo.at(-1) === 0x0a || corpo.at(-1) === 0x0d)) {
      corpo = corpo.subarray(0, -1);
    }
    try {
      const dados =
        filtros.length === 0
          ? corpo
          : inflateSync(corpo, { maxOutputLength: MAX_INFLADO - inflado });
      inflado += dados.length;
      corpus.push(dados.toString('latin1'));
    } catch {
      return { ok: false, motivo: 'pdf_nao_inspecionavel' };
    }
  }

  const todos = nomes(corpus.join('\n'));
  for (const [motivo, lista] of PROIBIDOS) {
    if (lista.some((n) => todos.has(n))) return { ok: false, motivo };
  }

  // Info dictionaries (every revision of the file).
  const infos = [...planoTexto.matchAll(/\/Info\s+(\d+)\s+(\d+)\s+R/g)];
  for (const [, num = '', ger = ''] of infos) {
    const obj = acharObjeto(planoTexto, num, ger);
    if (!obj) return { ok: false, motivo: 'pdf_metadados' };
    apagarStrings(buf, obj[0], obj[1]);
    // Values stored as separate string objects (/Author 12 0 R).
    const refs = planoTexto.slice(obj[0], obj[1]).matchAll(/(\d+)\s+(\d+)\s+R/g);
    for (const [, refNum = '', refGer = ''] of refs) {
      const alvo = acharObjeto(planoTexto, refNum, refGer);
      if (!alvo) return { ok: false, motivo: 'pdf_metadados' };
      apagarStrings(buf, alvo[0], alvo[1]);
    }
  }

  // XMP metadata streams: overwritten with spaces when stored uncompressed.
  for (const s of streams) {
    if (!/\/Type\s*\/Metadata\b/.test(s.dict)) continue;
    if ([...nomes(s.dict)].some((n) => n === 'Filter'))
      return { ok: false, motivo: 'pdf_metadados' };
    buf.fill(0x20, s.inicio, s.fim);
  }

  return { ok: true, pdf: buf };
}
