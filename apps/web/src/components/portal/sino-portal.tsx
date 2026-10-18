import type { AvisosPortal } from '@glpi/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Carregando } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { cn, formatarDataHora } from '@/lib/utils';

const CHAVE_AVISOS = ['portal', 'avisos'] as const;
/** Panel width on a wide screen; on a phone it is the screen minus the 16 px gutters. */
const LARGURA_PAINEL = 320;
const MARGEM = 16;

/** Where the panel goes: under the bell, inside the screen, never off the left edge. */
function posicaoDoPainel(botao: DOMRect): { top: number; left: number; largura: number } {
  const largura = Math.min(LARGURA_PAINEL, window.innerWidth - 2 * MARGEM);
  const esquerda = Math.min(
    Math.max(MARGEM, botao.right - largura),
    window.innerWidth - MARGEM - largura,
  );
  return { top: botao.bottom + 4, left: esquerda, largura };
}

/**
 * The customer's bell (step 11). Opening the panel does not mark anything as read: a notice is
 * read when the customer clicks it, or with "Marcar todos como lidos". It is a button with
 * aria-expanded rather than a <details>, so it does not change which element the other
 * controls of the top bar find first. The panel is fixed under the bell and closes when the
 * page scrolls or the window changes size, so it never leaves the screen.
 */
export function SinoPortal() {
  const qc = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const [posicao, setPosicao] = useState<{ top: number; left: number; largura: number } | null>(
    null,
  );
  const raiz = useRef<HTMLDivElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const idPainel = useId();
  const idTitulo = useId();

  const q = useQuery({
    queryKey: CHAVE_AVISOS,
    queryFn: () => api<AvisosPortal>('/api/portal/avisos'),
    refetchInterval: 60_000,
  });
  const naoLidos = q.data?.naoLidos ?? 0;

  const atualizar = () => qc.invalidateQueries({ queryKey: CHAVE_AVISOS });

  const marcarUm = useMutation({
    mutationFn: (id: string) => api<undefined>(`/api/portal/avisos/${id}/lida`, { corpo: {} }),
    onSettled: () => void atualizar(),
  });
  const marcarTodos = useMutation({
    mutationFn: () => api<undefined>('/api/portal/avisos/lidas', { corpo: {} }),
    onSettled: () => void atualizar(),
  });

  // Close on an outside click, Escape, a page scroll or a window resize. Escape gives the focus
  // back to the bell button.
  useEffect(() => {
    if (!aberto) return;
    const fechar = (e: Event) => {
      if (e instanceof KeyboardEvent) {
        if (e.key !== 'Escape') return;
        setAberto(false);
        botao.current?.focus();
        return;
      }
      if (!raiz.current?.contains(e.target as Node)) setAberto(false);
    };
    const fecharAoMudarATela = () => setAberto(false);
    document.addEventListener('click', fechar);
    document.addEventListener('keydown', fechar);
    window.addEventListener('scroll', fecharAoMudarATela);
    window.addEventListener('resize', fecharAoMudarATela);
    return () => {
      document.removeEventListener('click', fechar);
      document.removeEventListener('keydown', fechar);
      window.removeEventListener('scroll', fecharAoMudarATela);
      window.removeEventListener('resize', fecharAoMudarATela);
    };
  }, [aberto]);

  const alternar = () => {
    if (aberto) {
      setAberto(false);
      return;
    }
    const caixa = botao.current?.getBoundingClientRect();
    if (caixa) setPosicao(posicaoDoPainel(caixa));
    void q.refetch();
    setAberto(true);
  };

  return (
    <div ref={raiz} className="relative">
      <button
        ref={botao}
        type="button"
        onClick={alternar}
        aria-expanded={aberto}
        aria-controls={idPainel}
        aria-label={naoLidos > 0 ? `Avisos, ${naoLidos} não lidos` : 'Avisos'}
        className="relative flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-control hover:bg-surface sm:min-h-9 sm:min-w-9"
      >
        <Bell className="size-5" aria-hidden />
        {naoLidos > 0 && (
          <span
            aria-hidden
            className="absolute top-1 right-1 min-w-4 rounded-full bg-destructive px-1 text-center text-[10px] font-semibold text-white"
          >
            {naoLidos}
          </span>
        )}
      </button>

      {aberto && posicao && (
        <div
          id={idPainel}
          role="region"
          aria-labelledby={idTitulo}
          style={{ top: posicao.top, left: posicao.left, width: posicao.largura }}
          className="fixed z-20 rounded-card border border-border bg-background p-2 shadow-lg"
        >
          <h2 id={idTitulo} className="px-2 pt-1 pb-2 font-medium">
            Avisos
          </h2>
          <Button
            type="button"
            variante="secundario"
            className="mb-2 w-full"
            disabled={naoLidos === 0 || marcarTodos.isPending}
            onClick={() => marcarTodos.mutate(undefined)}
          >
            Marcar todos como lidos
          </Button>
          {marcarTodos.isError && (
            <Alerta tipo="erro" className="mb-2">
              Não foi possível marcar os avisos. Tente de novo.
            </Alerta>
          )}

          {q.isPending && <Carregando />}
          {q.isError && (
            <div className="px-2 pb-2">
              <Alerta tipo="erro" className="mb-2">
                {mensagemDeErro(q.error)}
              </Alerta>
              <Button type="button" variante="secundario" onClick={() => void q.refetch()}>
                Tentar de novo
              </Button>
            </div>
          )}
          {q.data?.avisos.length === 0 && (
            <p className="px-2 pb-2 text-muted-foreground">Nenhum aviso por enquanto.</p>
          )}
          {q.data && q.data.avisos.length > 0 && (
            <ul className="max-h-[60dvh] overflow-y-auto">
              {q.data.avisos.map((a) => (
                <li key={a.id}>
                  <Link
                    to={`/meus-chamados/${a.chamadoId}`}
                    onClick={() => {
                      setAberto(false);
                      if (!a.lido) marcarUm.mutate(a.id);
                    }}
                    className="block min-h-11 min-w-0 rounded-control px-2 py-2 no-underline hover:bg-surface"
                  >
                    {!a.lido && (
                      <span className="mr-1 inline-block rounded-control bg-accent px-1.5 text-xs font-semibold text-accent-foreground">
                        Novo
                      </span>
                    )}
                    <span className={cn('break-words text-sm', !a.lido && 'font-semibold')}>
                      {a.texto}
                    </span>
                    <span className="block text-xs break-words text-muted-foreground">
                      Chamado {a.numero} · {formatarDataHora(a.criadoEm)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
