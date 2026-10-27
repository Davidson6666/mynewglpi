import type { ArtigoPortal } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { Carregando, Vazio } from '@/components/ui/estados';
import { ErroDaApi, api } from '@/lib/api';
import { formatarDataPortal } from '@/lib/utils';
import { Cabecalho } from './placeholders';

/** A public article of the knowledge base, for the customer: plain text, one step per line. */
export function PortalArtigo() {
  const { id } = useParams();
  const q = useQuery({
    queryKey: ['portal', 'artigo', id],
    queryFn: () => api<ArtigoPortal>(`/api/portal/artigos/${id}`),
    enabled: Boolean(id),
    retry: false,
  });
  if (q.isPending) return <Carregando />;
  if (q.isError) {
    const naoExiste = q.error instanceof ErroDaApi && q.error.status === 404;
    return (
      <>
        <Cabecalho titulo="Artigo não encontrado" />
        <Vazio
          titulo={
            naoExiste ? 'Este artigo não está disponível.' : 'Não foi possível abrir o artigo.'
          }
        >
          Ele pode ter sido retirado. Se o problema continuar, abra um chamado.
        </Vazio>
      </>
    );
  }
  const a = q.data;
  return (
    <>
      <Link
        to="/meus-chamados/novo"
        className="mb-3 inline-flex items-center gap-1 text-sm no-underline hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Voltar para abrir o chamado
      </Link>
      <Cabecalho titulo={a.titulo} />
      <p className="mb-3 text-xs text-muted-foreground">
        Atualizado em {formatarDataPortal(a.atualizadoEm)}
      </p>
      <article
        aria-label={a.titulo}
        className="rounded-card border border-border p-4 break-words whitespace-pre-wrap"
      >
        {a.corpo || 'Este artigo ainda não tem texto.'}
      </article>
      <p className="mt-4 text-sm text-muted-foreground">
        Não resolveu? <Link to="/meus-chamados/novo">Abra um chamado</Link> e a equipe atende.
      </p>
    </>
  );
}
