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

const linha = (celulas: readonly CelulaDoRelatorio[]) => celulas.map(celulaCsv).join(SEPARADOR);

/** The whole report as one text: title, period, then each section with its header row, separated by a blank line. */
export function relatorioParaCsv(r: RelatorioGerado): string {
  const saida: string[] = [
    linha([r.titulo]),
    linha([`Período: ${r.periodo.de} a ${r.periodo.ate}`]),
    ...(r.cliente ? [linha([`Cliente: ${r.cliente}`])] : []),
    ...(r.nota ? [linha([r.nota])] : []),
  ];
  for (const s of r.secoes) {
    saida.push('', linha([s.titulo]), linha(s.colunas.map((c) => c.rotulo)));
    for (const l of s.linhas) saida.push(linha(s.colunas.map((c) => l[c.chave] ?? null)));
  }
  return `\uFEFF${saida.join('\r\n')}\r\n`;
}
