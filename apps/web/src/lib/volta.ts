/** Longest "volta" path accepted after login (a ticket or a machine page fits easily). */
const TAMANHO_MAXIMO = 300;

/** Control characters, space and every other whitespace (CR and LF included). */
function temControleOuEspaco(texto: string): boolean {
  for (const caractere of texto) {
    const codigo = caractere.codePointAt(0) ?? 0;
    if (codigo <= 0x20 || codigo === 0x7f) return true;
  }
  return false;
}

/**
 * Where to go after login, from the `volta` parameter. Only a path inside this app is accepted:
 * anything else (an external address, a protocol-relative "//host", a backslash that some
 * browsers read as a slash, control characters) falls back to the home screen "/".
 */
export function caminhoInternoSeguro(volta: string | null): string {
  if (volta === null || volta.length === 0 || volta.length > TAMANHO_MAXIMO) return '/';
  // A leading slash also rules out a scheme ("https:", "javascript:") before the first "/".
  if (!volta.startsWith('/') || volta.startsWith('//')) return '/';
  if (volta.includes('\\')) return '/';
  if (temControleOuEspaco(volta)) return '/';
  return volta;
}
