import type { ResumoDaFrota } from '@glpi/shared';
import { normalizar } from '@/components/maquinas/ajustes-filtro';

export type MinimoDeDias = 'todos' | 'mais_1_dia' | 'mais_7_dias';

export interface FiltroSemContato {
  /** '' = every customer. */
  clienteId: string;
  minimo: MinimoDeDias;
  busca: string;
}

/**
 * Narrows the list "Sem contato" by customer, by how long the machine has been stopped, and by a text in its name (no accents, no case).
 * A machine that never spoke has no date, so the day filters leave it out. The order of the list is kept.
 */
export function filtrarSemContato(
  lista: ResumoDaFrota['semContato'],
  filtro: FiltroSemContato,
): ResumoDaFrota['semContato'] {
  const busca = normalizar(filtro.busca);
  const minimoDias = filtro.minimo === 'mais_7_dias' ? 7 : filtro.minimo === 'mais_1_dia' ? 1 : 0;
  return lista.filter((x) => {
    if (filtro.clienteId && x.clienteId !== filtro.clienteId) return false;
    if (minimoDias > 0 && (x.diasParada === null || x.diasParada < minimoDias)) return false;
    if (busca && !normalizar(x.nome).includes(busca)) return false;
    return true;
  });
}
