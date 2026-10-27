import { BUSCA_ARTIGO_MIN, type ArtigoPortalResumo } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { Lightbulb } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '@/lib/api';

/** How long the person stops typing before the suggestions are asked for. */
const ESPERA_MS = 500;

/**
 * While the customer types the title of a ticket, the public articles of the knowledge base that match are suggested (stage 6, D5).
 * It never blocks: the ticket can be opened whatever the person reads. Only public articles come back (the server and the database
 * both refuse to send an internal one). Silent when there is nothing to suggest or the search fails.
 */
export function SugestoesDeArtigos({ titulo }: { titulo: string }) {
  const [busca, setBusca] = useState('');
  useEffect(() => {
    const limpo = titulo.replace(/\s+/g, ' ').trim();
    const t = setTimeout(() => setBusca(limpo.length >= BUSCA_ARTIGO_MIN ? limpo : ''), ESPERA_MS);
    return () => clearTimeout(t);
  }, [titulo]);
  const q = useQuery({
    queryKey: ['portal', 'artigos', busca],
    queryFn: () => api<ArtigoPortalResumo[]>(`/api/portal/artigos?q=${encodeURIComponent(busca)}`),
    enabled: busca !== '',
    staleTime: 60_000,
    retry: false,
  });
  if (busca === '' || !q.data || q.data.length === 0) return null;
  return (
    <section
      aria-label="Artigos que podem ajudar"
      className="flex flex-col gap-2 rounded-card border border-border bg-surface p-3"
    >
      <h2 className="flex items-center gap-1.5 text-sm font-semibold">
        <Lightbulb className="size-4" aria-hidden />
        Estes artigos podem resolver sem esperar
      </h2>
      <ul className="flex flex-col divide-y divide-border">
        {q.data.map((a) => (
          <li key={a.id} className="py-2">
            <Link to={`/ajuda/${a.id}`} className="font-medium break-words">
              {a.titulo}
            </Link>
            {a.trecho && <p className="text-sm break-words text-muted-foreground">{a.trecho}</p>}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        Se não resolver, é só continuar: você pode abrir o chamado mesmo assim.
      </p>
    </section>
  );
}
