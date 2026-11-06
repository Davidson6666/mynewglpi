import type { CelulaDoRelatorio, RelatorioGerado } from '@glpi/shared';

// CSV of a report. Brazilian spreadsheets expect ";" as the separator and a byte order mark to read accents; numbers keep the dot
// (the same value the screen shows is not re-formatted here). A cell that a spreadsheet could take for a FORMULA ("=", "+", "-", "@",
// tab or carriage return at the start) gets a leading apostrophe: a customer who writes "=HYPERLINK(...)" as a ticket title must
// not run anything on the manager's computer.

const SEPARADOR = ';';
const PERIGOSO = /^[=+\-@\t\r]/;

export function celulaCsv(valor: CelulaDoRelatorio): string {
  if (valor === null) return '';
  let texto = typeof valor === 'number' ? String(valor) : valor;
  // A negative number is a number, not a formula: it is the only start with "-" that stays as it is.
  if (typeof valor === 'string' && PERIGOSO.test(texto)) texto = `'${texto}`;
  if (/["\n\r;]/.test(texto)) texto = `"${texto.replaceAll('"', '""')}"`;
  return texto;
}

/** "Período: de a até" for a period report; "Posição em: dia" for the inventory, which is the state of one day. */
export function periodoEmTexto(r: RelatorioGerado): string {
  return r.tipo === 'inventario'
    ? `Posição em: ${r.periodo.ate}`
    : `Período: ${r.periodo.de} a ${r.periodo.ate}`;
}

const linha = (celulas: readonly CelulaDoRelatorio[]) => celulas.map(celulaCsv).join(SEPARADOR);

/** The whole report as one text: title, period, then each section with its header row, separated by a blank line. */
export function relatorioParaCsv(r: RelatorioGerado): string {
  const saida: string[] = [
    linha([r.titulo]),
    linha([periodoEmTexto(r)]),
    ...(r.cliente ? [linha([`Cliente: ${r.cliente}`])] : []),
    ...(r.nota ? [linha([r.nota])] : []),
  ];
  for (const s of r.secoes) {
    // The columns meant only for reading (screen and PDF) are not in the spreadsheet.
    const colunas = s.colunas.filter((c) => c.destino !== 'leitura');
    // A section made only of reading columns (the diagnostic by machine) has nothing to put in the spreadsheet.
    if (colunas.length === 0) continue;
    saida.push('', linha([s.titulo]), linha(colunas.map((c) => c.rotulo)));
    for (const l of s.linhas) saida.push(linha(colunas.map((c) => l[c.chave] ?? null)));
  }
  return `\uFEFF${saida.join('\r\n')}\r\n`;
}
