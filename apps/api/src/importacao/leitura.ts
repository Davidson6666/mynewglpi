import { LINHAS_MAXIMAS_IMPORTACAO, TAMANHO_MAXIMO_IMPORTACAO } from '@glpi/shared';
import { ErroHttp } from '../erros.js';

/**
 * Single entry point for reading an uploaded spreadsheet into rows of strings.
 * CSV is read here without dependencies. XLSX is pending the library decision recorded in
 * docs/etapa-2.md ("Dependência nova: exceljs"); it plugs in at `lerPlanilha` only.
 */

export interface Planilha {
  cabecalho: string[];
  /** Data rows; `numero` is the spreadsheet row number (header is row 1). */
  linhas: { numero: number; celulas: string[] }[];
}

const MSG_TIPO = 'Envie um arquivo CSV (.csv). Outros formatos não são aceitos.';
const MSG_XLSX =
  'Arquivos do Excel (.xlsx) ainda não são aceitos. No Excel, use "Salvar como" e escolha "CSV (separado por vírgulas)".';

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

export function lerPlanilha(nomeArquivo: string, conteudoBase64: string): Planilha {
  const bytes = Buffer.from(conteudoBase64, 'base64');
  if (bytes.length > TAMANHO_MAXIMO_IMPORTACAO) {
    throw new ErroHttp(413, 'O arquivo passa de 5 MB. Divida a planilha em partes menores.');
  }
  const extensao = nomeArquivo.toLowerCase().split('.').pop();
  const zip = bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  if (extensao === 'xlsx' || zip) throw new ErroHttp(415, MSG_XLSX);
  if (extensao !== 'csv' || bytes.includes(0)) throw new ErroHttp(415, MSG_TIPO);

  const tabela = lerCsv(decodificar(bytes)).filter((l) => l.some((c) => c.trim() !== ''));
  const [cabecalho, ...resto] = tabela;
  if (!cabecalho) throw new ErroHttp(400, 'A planilha está vazia.');
  if (resto.length > LINHAS_MAXIMAS_IMPORTACAO) {
    throw new ErroHttp(
      400,
      `A planilha tem ${resto.length} linhas. O limite é de ${LINHAS_MAXIMAS_IMPORTACAO} por arquivo; divida em partes.`,
    );
  }
  return {
    cabecalho: cabecalho.map(normalizarColuna),
    linhas: resto.map((celulas, i) => ({ numero: i + 2, celulas: celulas.map((c) => c.trim()) })),
  };
}
