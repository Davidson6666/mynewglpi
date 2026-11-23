// The search and the filter of the tweaks screen (2026-11-23). Pure, so it is tested without a browser.

export type FiltroDeEstado = 'todos' | 'aplicados' | 'nao_aplicados';

/** Lower case, no accents, no spaces at the ends: "  HIBERNAÇÃO " matches "hibernacao". */
export function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLowerCase();
}

/**
 * Narrows the ids of a column by the text (in the label) and by the state. "nao_aplicados" is everything that is not applied (partial and
 * "sem leitura" included): it is the list of what could still be done. The order of the column is kept.
 */
export function filtrarIds<T extends string>(
  ids: readonly T[],
  filtro: { busca: string; estado: FiltroDeEstado },
  rotuloDe: (id: T) => string,
  estadoDe: (id: T) => string,
): T[] {
  const busca = normalizar(filtro.busca);
  return ids.filter((id) => {
    if (busca && !normalizar(rotuloDe(id)).includes(busca)) return false;
    const aplicado = estadoDe(id) === 'aplicado';
    if (filtro.estado === 'aplicados') return aplicado;
    if (filtro.estado === 'nao_aplicados') return !aplicado;
    return true;
  });
}

/** How many of ALL the tweaks of a column are applied (the counter does not shrink with the search). */
export function contarAplicados<T extends string>(ids: readonly T[], estadoDe: (id: T) => string): number {
  return ids.filter((id) => estadoDe(id) === 'aplicado').length;
}
