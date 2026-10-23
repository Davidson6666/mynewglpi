import type { MaquinaComSerialDivergente } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';

/**
 * Card of the panel (team): the machines whose typed serial differs from the one the agent collected, and
 * nobody has said yet which is right. The agent never replaces a typed serial; the team decides on the machine
 * record. The database already limits the list to the user's portfolio.
 */
export function CartaoSerialDivergente() {
  const q = useQuery({
    queryKey: ['seriais-divergentes'],
    queryFn: () => api<MaquinaComSerialDivergente[]>('/api/maquinas/serial-divergente'),
    refetchInterval: 120_000,
  });

  return (
    <section
      aria-labelledby="titulo-seriais"
      className="rounded-card border border-border bg-background p-4"
    >
      <h2 id="titulo-seriais" className="text-base font-semibold">
        Seriais divergentes
        {q.data && q.data.length > 0 && (
          <span className="ml-2 rounded-control bg-[var(--status-aguardando-bg)] px-1.5 py-0.5 align-middle text-xs font-medium text-[var(--status-aguardando-fg)] tabular">
            {q.data.length}
          </span>
        )}
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        O serial digitado é diferente do que o agente leu na máquina. O agente nunca troca o serial
        digitado: abra a ficha e diga qual está certo.
      </p>
      <div className="mt-3">
        {q.isPending && <Carregando />}
        {q.isError && (
          <ErroAoCarregar
            mensagem={mensagemDeErro(q.error)}
            tentarDeNovo={() => void q.refetch()}
          />
        )}
        {q.data?.length === 0 && (
          <p className="text-muted-foreground">Nenhum serial divergente no momento.</p>
        )}
        {q.data && q.data.length > 0 && (
          <ul className="flex flex-col divide-y divide-border">
            {q.data.map((m) => (
              <li key={m.id}>
                <Link
                  to={`/maquinas/${m.id}`}
                  className="flex flex-col gap-0.5 py-2 no-underline hover:bg-surface"
                >
                  <span className="font-medium break-words">{m.nome}</span>
                  <span className="text-xs text-muted-foreground break-words">{m.clienteNome}</span>
                  <span className="text-xs break-words">
                    Digitado: <span className="font-mono">{m.digitado}</span> · Coletado pelo
                    agente: <span className="font-mono">{m.coletado}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
