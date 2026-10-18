import { formatarDataHoraCliente, type AcessoPortal } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { Cabecalho } from './placeholders';

// "Acessos" (step 13): what the people of the customer's company did in the system, for the
// customer manager. The API picks the rows and the sentences; the page only shows them. Cards,
// not a table, so nothing scrolls sideways on a phone.

/** Newest first, as the API sends them. */
export function PortalAcessos() {
  const q = useQuery({
    queryKey: ['portal', 'acessos'],
    queryFn: () => api<AcessoPortal[]>('/api/portal/acessos'),
  });

  return (
    <>
      <Cabecalho titulo="Acessos" />
      <p className="mb-6 break-words text-muted-foreground">
        Mostra o que as pessoas da sua empresa fizeram no sistema: entradas, convites aceitos,
        chamados, comentários e downloads. Não mostra endereços de rede (IP) nem o que a equipe da
        Cybertec faz.
      </p>
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data?.length === 0 && <Vazio titulo="Nenhuma atividade para mostrar ainda." />}
      {q.data && q.data.length > 0 && (
        <ol className="flex flex-col gap-3" aria-label="Atividades recentes">
          {q.data.map((a, i) => (
            <li
              key={`${a.quando}-${a.usuario}-${i}`}
              className="flex min-w-0 flex-col gap-1 rounded-card border border-border px-4 py-3"
            >
              <time dateTime={a.quando} className="text-sm text-muted-foreground tabular-nums">
                {formatarDataHoraCliente(new Date(a.quando))}
              </time>
              <span className="font-medium break-words">{a.usuario}</span>
              <span className="break-words">{a.texto}</span>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
