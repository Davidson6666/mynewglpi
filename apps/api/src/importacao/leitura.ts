import { LINHAS_MAXIMAS_IMPORTACAO, TAMANHO_MAXIMO_IMPORTACAO } from '@glpi/shared';
import { readSheet } from 'read-excel-file/node';
import { ErroHttp } from '../erros.js';

/**
 * Single entry point for reading an uploaded spreadsheet into rows of strings.
 * CSV is read here without dependencies; XLSX with read-excel-file (approved in
 * docs/etapa-3.md), after checking the uncompressed size declared in the ZIP.
 */

export interface Planilha {
  cabecalho: string[];
  /** Data rows; `numero` is the spreadsheet row number (header is row 1). */
  linhas: { numero: number; celulas: string[] }[];
}

const MSG_TIPO =
  'Envie uma planilha CSV (.csv) ou do Excel (.xlsx). Outros formatos não são aceitos.';

/** Excel in Portuguese saves CSV as Windows-1252; modern tools use UTF-8 (often with BOM). */
export function decodificar(bytes: Buffer): string {
  let texto: string;
  try {
    texto = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    texto = new TextDecoder('windows-1252').decode(bytes);
  }
  return texto.startsWith('\u{FEFF}') ? texto.slice(1) : texto;
}

/** Picks ';' or ',' by counting them in the header line, outside quotes. */
function detectarSeparador(texto: string): ';' | ',' {
  let pv = 0;
  let v = 0;
  let aspas = false;
  for (const c of texto) {
    if (c === '"') aspas = !aspas;
    else if (!aspas && (c === '\n' || c === '\r')) break;
    else if (!aspas && c === ';') pv++;
    else if (!aspas && c === ',') v++;
  }
  return pv >= v ? ';' : ',';
}

/** RFC 4180 parser: quoted fields, escaped quotes (""), CRLF/LF, line breaks inside quotes. */
export function lerCsv(texto: string): string[][] {
  const sep = detectarSeparador(texto);
  const linhas: string[][] = [];
  let linha: string[] = [];
  let campo = '';
  let aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c === '"') {
        if (texto[i + 1] === '"') {
          campo += '"';
          i++;
        } else {
          aspas = false;
        }
      } else {
        campo += c;
      }
    } else if (c === '"') {
      aspas = true;
    } else if (c === sep) {
      linha.push(campo);
      campo = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      linha.push(campo);
      linhas.push(linha);
      linha = [];
      campo = '';
    } else {
      campo += c;
    }
  }
  if (campo !== '' || linha.length > 0) {
    linha.push(campo);
    linhas.push(linha);
  }
  return linhas;
}

const PREPOSICOES = new Set(['do', 'da', 'de', 'dos', 'das']);

/** "Código do cliente" / "codigo_cliente" / "CODIGO CLIENTE" all become "codigo_cliente". */
export function normalizarColuna(nome: string): string {
  return nome
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((p) => p && !PREPOSICOES.has(p))
    .join('_');
}

/** Uncompressed size limit for XLSX (protection against zip bombs). */
export const TAMANHO_DESCOMPACTADO_MAXIMO = 50 * 1024 * 1024;
const MSG_XLSX_INVALIDO =
  'Não foi possível ler esta planilha do Excel. Salve de novo como .xlsx ou como CSV.';
const MSG_XLSX_GRANDE =
  'A planilha do Excel é grande demais depois de descompactada. Divida em partes ou salve como CSV.';

/**
 * Total uncompressed size declared in the ZIP central directory, read before any
 * decompression. ZIP64 archives are refused (a spreadsheet of this size never needs it).
 * Returns null when the structure is not a valid ZIP.
 */
export function tamanhoDescompactado(zip: Buffer): number | null {
  const ASSINATURA_FIM = 0x06054b50;
  const ASSINATURA_ENTRADA = 0x02014b50;
  // End of central directory: 22 bytes + up to 65535 of comment.
  let fim = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65_535); i--) {
    if (zip.readUInt32LE(i) === ASSINATURA_FIM) {
      fim = i;
      break;
    }
  }
  if (fim < 0) return null;
  const entradas = zip.readUInt16LE(fim + 10);
  const inicio = zip.readUInt32LE(fim + 16);
  if (entradas === 0xffff || inicio === 0xffffffff) return null; // ZIP64
  let pos = inicio;
  let total = 0;
  for (let n = 0; n < entradas; n++) {
    if (pos + 46 > zip.length || zip.readUInt32LE(pos) !== ASSINATURA_ENTRADA) return null;
    const descompactado = zip.readUInt32LE(pos + 24);
    if (descompactado === 0xffffffff) return null; // ZIP64
    total += descompactado;
    pos +=
      46 + zip.readUInt16LE(pos + 28) + zip.readUInt16LE(pos + 30) + zip.readUInt16LE(pos + 32);
  }
  return total;
}

/** Cell value to text, as the CSV path produces it. Dates become dd/mm/aaaa. */
function textoDaCelula(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    const d = String(v.getUTCDate()).padStart(2, '0');
    const m = String(v.getUTCMonth() + 1).padStart(2, '0');
    return `${d}/${m}/${v.getUTCFullYear()}`;
  }
  return String(v).trim();
}

async function lerXlsx(bytes: Buffer): Promise<string[][]> {
  const total = tamanhoDescompactado(bytes);
  if (total === null) throw new ErroHttp(415, MSG_XLSX_INVALIDO);
  if (total > TAMANHO_DESCOMPACTADO_MAXIMO) throw new ErroHttp(413, MSG_XLSX_GRANDE);
  let dados: unknown[][];
  try {
    dados = await readSheet(bytes);
  } catch {
    throw new ErroHttp(415, MSG_XLSX_INVALIDO);
  }
  return dados.map((linha) => linha.map(textoDaCelula));
}

export async function lerPlanilha(nomeArquivo: string, conteudoBase64: string): Promise<Planilha> {
  const bytes = Buffer.from(conteudoBase64, 'base64');
  if (bytes.length > TAMANHO_MAXIMO_IMPORTACAO) {
    throw new ErroHttp(413, 'O arquivo passa de 5 MB. Divida a planilha em partes menores.');
  }
  const extensao = nomeArquivo.toLowerCase().split('.').pop();
  const zip = bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));

  let tabela: string[][];
  if (extensao === 'xlsx') {
    if (!zip) throw new ErroHttp(415, MSG_XLSX_INVALIDO);
    tabela = await lerXlsx(bytes);
  } else if (extensao === 'csv' && !zip && !bytes.includes(0)) {
    tabela = lerCsv(decodificar(bytes));
  } else {
    throw new ErroHttp(415, MSG_TIPO);
  }

  tabela = tabela.filter((l) => l.some((c) => c.trim() !== ''));
  const [cabecalho, ...resto] = tabela;
  if (!cabecalho) throw new ErroHttp(400, 'A planilha está vazia.');
  if (resto.length > LINHAS_MAXIMAS_IMPORTACAO) {
    throw new ErroHttp(
      400,
      `A planilha tem ${resto.length} linhas. O limite é de ${LINHAS_MAXIMAS_IMPORTACAO} por arquivo; divida em partes.`,
    );
  }
  const colunas = cabecalho.map(normalizarColuna);
  const iCnpj = colunas.indexOf('cnpj');
  return {
    cabecalho: colunas,
    linhas: resto.map((celulas, i) => ({
      numero: i + 2,
      celulas: celulas.map((c, j) => {
        const v = c.trim();
        // Excel stores a CNPJ typed as a number without its leading zeros.
        return j === iCnpj && /^\d{1,13}$/.test(v) ? v.padStart(14, '0') : v;
      }),
    })),
  };
}
