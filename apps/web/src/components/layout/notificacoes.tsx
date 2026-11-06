import type { TipoNotificacao } from '@glpi/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { api } from '@/lib/api';
import type { Notificacao } from '@/lib/tipos';
import { formatarDataHora } from '@/lib/utils';

const TEXTO: Record<TipoNotificacao, string> = {
  chamado_novo: 'Chamado novo',
  chamado_critico: 'Chamado crítico',
  sla_alerta: 'Prazo perto de vencer',
  sla_estourado: 'Prazo estourado',
  escalonamento: 'Escalonado para você',
  comentario: 'Novo comentário',
  atribuido: 'Chamado atribuído a você',
  envio_falhou: 'Falha no envio',
  status_alterado: 'Status do chamado alterado',
  reaberto: 'Chamado reaberto pelo cliente',
  solicitacao_lgpd: 'Nova solicitação de dados (LGPD)',
  disco_falhando: 'HD/SSD prestes a falhar',
};

/** Panel notifications. Failed Telegram deliveries also show here for managers. */
export function SinoNotificacoes() {
  const qc = useQueryClient();
  const detalhes = useRef<HTMLDetailsElement>(null);
  const q = useQuery({
    queryKey: ['notificacoes'],
    queryFn: () => api<Notificacao[]>('/api/notificacoes'),
    refetchInterval: 60_000,
  });
  const naoLidas = q.data?.filter((n) => !n.lidaEm && n.canal === 'painel').length ?? 0;

  useEffect(() => {
    const fechar = (e: Event) => {
      const d = detalhes.current;
      if (
        d?.open &&
        (e instanceof KeyboardEvent ? e.key === 'Escape' : !d.contains(e.target as Node))
      )
        d.open = false;
    };
    document.addEventListener('click', fechar);
    document.addEventListener('keydown', fechar);
    return () => {
      document.removeEventListener('click', fechar);
      document.removeEventListener('keydown', fechar);
    };
  }, []);

  const abrir = async () => {
    if (naoLidas > 0) {
      await api('/api/notificacoes/lidas', { metodo: 'POST', corpo: {} });
      void qc.invalidateQueries({ queryKey: ['notificacoes'] });
    }
  };

  return (
    <details
      ref={detalhes}
      className="relative"
      onToggle={(e) => (e.currentTarget.open ? void abrir() : undefined)}
    >
      <summary
        className="relative flex min-h-11 min-w-11 cursor-pointer list-none items-center justify-center rounded-control hover:bg-surface sm:min-h-9 sm:min-w-9 [&::-webkit-details-marker]:hidden"
        aria-label={naoLidas ? `Notificações: ${naoLidas} novas` : 'Notificações'}
      >
        <Bell className="size-5" aria-hidden />
        {naoLidas > 0 && (
          <span className="absolute top-1 right-1 min-w-4 rounded-full bg-destructive px-1 text-center text-[10px] font-semibold text-white">
            {naoLidas}
          </span>
        )}
      </summary>
      <div className="absolute right-0 z-20 mt-1 w-80 max-w-[calc(100vw-2rem)] rounded-card border border-border bg-background p-2 shadow-lg">
        <p className="px-2 pt-1 pb-2 font-medium">Notificações</p>
        {q.data?.length === 0 && (
          <p className="px-2 pb-2 text-muted-foreground">Nada por enquanto.</p>
        )}
        <ul className="max-h-[60dvh] overflow-y-auto">
          {q.data?.map((n) => (
            <li key={n.id}>
              <Link
                // A data request (LGPD) has no ticket: it opens the request list (step 13).
                to={
                  n.tipo === 'solicitacao_lgpd'
                    ? '/lgpd'
                    : n.tipo === 'disco_falhando' && n.maquinaId
                      ? `/maquinas/${n.maquinaId}`
                      : n.chamadoId
                        ? `/chamados/${n.chamadoId}`
                        : '/fila'
                }
                onClick={() => {
                  if (detalhes.current) detalhes.current.open = false;
                }}
                className="block rounded-control px-2 py-2 no-underline hover:bg-surface"
              >
                <span className="block text-sm font-medium">
                  {n.canal === 'telegram' && n.status === 'falhou' ? 'Telegram não entregue: ' : ''}
                  {TEXTO[n.tipo]}
                </span>
                {(n.titulo ?? n.maquinaNome) && (
                  <span className="block truncate text-xs">{n.titulo ?? n.maquinaNome}</span>
                )}
                <span className="block text-xs text-muted-foreground tabular">
                  {formatarDataHora(n.criadaEm)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
