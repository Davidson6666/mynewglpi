// A minimal .xlsx writer (David, 2026-11-07), made by hand with fflate (already a dependency) so the sheet export needs no new library.
// Every cell is TEXT (`inlineStr`): a value that starts with "=", "+", "-" or "@" is shown as text and never evaluated as a formula.
// The first row of each sheet is bold. Only what the customer sheet needs: sheets, rows, text and numbers.
import { strToU8, zipSync } from 'fflate';

export type Celula = string | number | null | undefined;

export interface Folha {
  nome: string;
  linhas: Celula[][];
}

/** Text XML can carry: the control characters it forbids (and lone surrogates) are dropped. */
function limpo(texto: string): string {
  let saida = '';
  for (const c of texto) {
    const cp = c.codePointAt(0) ?? 0;
    if (cp === 0x9 || cp === 0xa || cp === 0xd) saida += c;
    else if (cp < 0x20 || (cp >= 0xd800 && cp <= 0xdfff) || cp === 0xfffe || cp === 0xffff)
      continue;
    else saida += c;
  }
  return saida;
}

const escapar = (texto: string) =>
  limpo(texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** A sheet name Excel accepts: no `\ / ? * [ ] :`, at most 31 letters, never empty. */
function nomeDaFolha(nome: string, posicao: number): string {
  const limpoNome = limpo(nome)
    .replace(/[\\/?*[\]:]/g, '-')
    .trim()
    .slice(0, 31);
  return limpoNome || `Folha ${posicao}`;
}

/** 0 -> A, 25 -> Z, 26 -> AA. */
function coluna(i: number): string {
  let n = i + 1;
  let letras = '';
  while (n > 0) {
    const resto = (n - 1) % 26;
    letras = String.fromCharCode(65 + resto) + letras;
    n = Math.floor((n - 1) / 26);
  }
  return letras;
}

function xmlDaFolha(linhas: Celula[][]): string {
  const colunas = Math.max(1, ...linhas.map((l) => l.length));
  const linhasXml = linhas
    .map((linha, r) => {
      const celulas = linha
        .map((valor, c) => {
          if (valor === null || valor === undefined || valor === '') return '';
          const ref = `${coluna(c)}${r + 1}`;
          const estilo = r === 0 ? ' s="1"' : '';
          if (typeof valor === 'number') return `<c r="${ref}"${estilo}><v>${valor}</v></c>`;
          return `<c r="${ref}"${estilo} t="inlineStr"><is><t xml:space="preserve">${escapar(valor)}</t></is></c>`;
        })
        .join('');
      return `<row r="${r + 1}">${celulas}</row>`;
    })
    .join('');
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<cols><col min="1" max="${colunas}" width="28" customWidth="1"/></cols>` +
    `<sheetData>${linhasXml}</sheetData></worksheet>`
  );
}

const ESTILOS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
  '</styleSheet>';

export function montarXlsx(folhas: Folha[]): Buffer {
  const nomes: string[] = [];
  const unicos = folhas.map((f, i) => {
    let nome = nomeDaFolha(f.nome, i + 1);
    // Excel refuses two sheets with the same name (compared without caring for the case).
    while (nomes.some((n) => n.toLowerCase() === nome.toLowerCase()))
      nome = `${nome.slice(0, 28)}-${i + 1}`;
    nomes.push(nome);
    return nome;
  });
  const arquivos: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        folhas
          .map(
            (_, i) =>
              `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
          )
          .join('') +
        '</Types>',
    ),
    '_rels/.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>',
    ),
    'xl/workbook.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
        unicos
          .map(
            (nome, i) => `<sheet name="${escapar(nome)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
          )
          .join('') +
        '</sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        folhas
          .map(
            (_, i) =>
              `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
          )
          .join('') +
        `<Relationship Id="rId${folhas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        '</Relationships>',
    ),
    'xl/styles.xml': strToU8(ESTILOS),
  };
  folhas.forEach((f, i) => {
    arquivos[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(xmlDaFolha(f.linhas));
  });
  return Buffer.from(zipSync(arquivos));
}
