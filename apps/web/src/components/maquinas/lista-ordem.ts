import { estadoDoAgente } from '@glpi/shared';
import type { MaquinaResumo } from '@/lib/tipos';

export type Ordem = 'nome' | 'recentes' | 'contato' | 'sem_contato';
export type Situacao = '' | 'online' | 'offline' | 'sem_agente';

/** The simple filter of the machine list: by what the agent says now (David, 2026-12-05). */
export function passaSituacao(m: MaquinaResumo, situacao: Situacao, agora = new Date()): boolean {
  return !situacao || estadoDoAgente(m.statusAgente, m.ultimoContatoEm, agora) === situacao;
}

const tempo = (v: string | null | undefined) => (v ? new Date(v).getTime() : null);

/** Newest (or oldest) first, and the machines without the date always at the end. */
function porData(
  data: (m: MaquinaResumo) => string | null | undefined,
  maisNovaPrimeiro: boolean,
) {
  return (a: MaquinaResumo, b: MaquinaResumo) => {
    const x = tempo(data(a));
    const y = tempo(data(b));
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return maisNovaPrimeiro ? y - x : x - y;
  };
}

/** Sorts a copy of the list; the screen still groups by unit and sector, so this orders the machines inside each group. */
export function ordenar(lista: MaquinaResumo[], ordem: Ordem): MaquinaResumo[] {
  const copia = [...lista];
  if (ordem === 'recentes') return copia.sort(porData((m) => m.cadastradaEm, true));
  if (ordem === 'contato') return copia.sort(porData((m) => m.ultimoContatoEm, true));
  if (ordem === 'sem_contato') return copia.sort(porData((m) => m.ultimoContatoEm, false));
  return copia.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}
