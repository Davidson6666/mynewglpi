import type { Permissao, SessaoUsuario, Visao } from '@glpi/shared';
import { QueryCache, QueryClient, useQuery } from '@tanstack/react-query';
import { api, ErroDaApi } from './api';

export const CHAVE_SESSAO = ['sessao'] as const;

/**
 * True from the moment the user asks to log out until the login screen shows. A late 401 on a
 * protected screen during that time is the logout itself, not an expired session, so it must
 * not add "?volta=<page>" to the login address.
 */
export const saida = { emAndamento: false };

export const queryClient: QueryClient = new QueryClient({
  // Any 401 means the session ended (expired, revoked or user deactivated): drop it,
  // and the protected layout sends the user back to the login screen.
  queryCache: new QueryCache({
    onError: (e) => {
      if (e instanceof ErroDaApi && e.status === 401) queryClient.setQueryData(CHAVE_SESSAO, null);
    },
  }),
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: true, staleTime: 30_000 } },
});

export function useSessao() {
  return useQuery({
    queryKey: CHAVE_SESSAO,
    queryFn: async (): Promise<SessaoUsuario | null> => {
      try {
        return await api<SessaoUsuario>('/api/auth/sessao');
      } catch (e) {
        if (e instanceof ErroDaApi && e.status === 401) return null;
        throw e;
      }
    },
  });
}

export function tem(u: SessaoUsuario, ...permissoes: Permissao[]): boolean {
  return permissoes.some((p) => u.permissoes.includes(p));
}

export const CAMINHO_VISAO: Record<Visao, string> = {
  usuarios: '/usuarios',
  painel: '/painel',
  fila: '/fila',
  meus_chamados: '/meus-chamados',
};
