import type { ChamadoDoPc, PcEu } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { useSessao } from './sessao';

// The portal of a COMPUTER (docs/acesso-pelo-pc.md): the session of the shortcut "Abrir chamado" speaks for one machine.

/** Where the tickets of this session live: the computer has its own pages, a person of the customer the usual ones. */
export function useBaseDosChamados(): string {
  const { data } = useSessao();
  return data?.maquina ? '/pc/chamados' : '/meus-chamados';
}

/** The computer, its customer and the names a person may pick. */
export function usePcEu() {
  return useQuery({ queryKey: ['pc', 'eu'], queryFn: () => api<PcEu>('/api/pc/eu') });
}

/** Every ticket about this computer. Refreshed once a minute: the technician may have solved one. */
export function usePcChamados() {
  return useQuery({
    queryKey: ['pc', 'chamados'],
    queryFn: () => api<ChamadoDoPc[]>('/api/pc/chamados'),
    refetchInterval: 60_000,
  });
}

const CHAVE_PESSOA = 'pc:pessoa';

/** The name picked last time on this browser (a convenience: nothing depends on it). */
export function lembrarPessoa(): string {
  try {
    return localStorage.getItem(CHAVE_PESSOA) ?? '';
  } catch {
    return '';
  }
}

export function guardarPessoa(valor: string): void {
  try {
    localStorage.setItem(CHAVE_PESSOA, valor);
  } catch {
    // Private window or blocked storage: the person just picks again.
  }
}
