import { buscaPortalSchema, type BuscaPortal } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { CartaoChamado } from '@/components/portal/chamado-portal';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { Cabecalho } from './placeholders';

/**
 * Search results of the customer portal (the top-bar form sends the text here). Only the
 * customer's own tickets and the names of their machines; no technical data.
 */
export function PortalBusca() {
  const [params] = useSearchParams();
  const textoBruto = params.get('q') ?? '';
  const texto = textoBruto.trim();
  const verificacao = buscaPortalSchema.safeParse({ q: texto });
  const valido = verificacao.success;

  const q = useQuery({
    queryKey: ['portal', 'busca', texto],
    queryFn: () => api<BuscaPortal>(`/api/portal/busca?q=${encodeURIComponent(texto)}`),
    enabled: valido,
  });

  return (
    <>
      <Cabecalho titulo="Resultados da busca" />
      {!valido && (
        // Too short or too long: the message comes from the shared schema, and nothing is sent.
        <p role="status" className="text-muted-foreground">
          {verificacao.error.issues[0]?.message}
        </p>
      )}
      {valido && q.isPending && <Carregando />}
      {valido && q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {valido && q.data && <Resultados resultado={q.data} texto={texto} />}
    </>
  );
}

function Resultados({ resultado, texto }: { resultado: BuscaPortal; texto: string }) {
  const nada = resultado.chamados.length === 0 && resultado.maquinas.length === 0;
  if (nada) {
    return (
      <div className="rounded-card border border-dashed border-border px-4 py-10 text-center">
        <p className="font-medium">Nada encontrado para “{texto}”.</p>
        <p className="mt-1 text-muted-foreground">
          Tente outra palavra, como parte do título do chamado ou o nome da máquina.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="busca-chamados">
        <h2 id="busca-chamados" className="mb-3 text-lg font-semibold">
          Chamados
        </h2>
        {resultado.chamados.length > 0 ? (
          <ul className="flex flex-col gap-3">
            {resultado.chamados.map((c) => (
              <CartaoChamado key={c.id} chamado={c} />
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">Nenhum chamado encontrado.</p>
        )}
      </section>
      <section aria-labelledby="busca-maquinas">
        <h2 id="busca-maquinas" className="mb-3 text-lg font-semibold">
          Máquinas
        </h2>
        {resultado.maquinas.length > 0 ? (
          <ul className="divide-y divide-border rounded-card border border-border">
            {resultado.maquinas.map((m) => (
              <li key={m.id}>
                <Link
                  to={`/minhas-maquinas/${m.id}`}
                  className="flex min-h-11 min-w-0 flex-col justify-center gap-0.5 px-4 py-3 no-underline hover:bg-surface"
                >
                  <span className="font-medium break-words">{m.nome}</span>
                  <span className="text-sm break-words text-muted-foreground">
                    {m.unidade}
                    {m.setor ? ` · ${m.setor}` : ''}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">Nenhuma máquina encontrada.</p>
        )}
      </section>
    </div>
  );
}
