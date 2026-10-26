import type { ResumoDasMaquinas } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { tempoDesde } from '@/components/maquinas/estado';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';

function Numero({
  rotulo,
  valor,
  destaque,
}: {
  rotulo: string;
  valor: number;
  destaque?: boolean;
}) {
  return (
    <div className="rounded-card border border-border p-3">
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p
        className={`tabular text-2xl font-semibold ${destaque && valor > 0 ? 'text-destructive' : ''}`}
      >
        {valor}
      </p>
    </div>
  );
}

/** The numbers at the top of the panel: how many machines are online, offline, without agent or waiting for approval. */
export function ResumoDasMaquinasDoPainel() {
  const q = useQuery({
    queryKey: ['maquinas-resumo'],
    queryFn: () => api<ResumoDasMaquinas>('/api/maquinas/resumo'),
    // Online/offline changes with the clock: look again from time to time while the panel is open.
    refetchInterval: 60_000,
  });
  if (q.isPending) return <Carregando />;
  if (q.isError) {
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  }
  const r = q.data;
  return (
    <section aria-labelledby="resumo-maquinas" className="flex flex-col gap-3">
      <h2 id="resumo-maquinas" className="font-semibold">
        Máquinas
      </h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Numero rotulo="Total ativas" valor={r.total} />
        <Numero rotulo="Online" valor={r.online} />
        <Numero rotulo="Offline" valor={r.offline} destaque />
        <Numero rotulo="Sem agente" valor={r.semAgente} />
        <Numero rotulo="Aguardando aprovação" valor={r.aguardandoAprovacao} />
      </div>
    </section>
  );
}

/** The machines with an agent that has been silent the longest, so that a dead agent is noticed. */
export function CartaoSemContato() {
  const q = useQuery({
    queryKey: ['maquinas-resumo'],
    queryFn: () => api<ResumoDasMaquinas>('/api/maquinas/resumo'),
    refetchInterval: 60_000,
  });
  return (
    <section aria-labelledby="sem-contato" className="rounded-card border border-border p-4">
      <h2 id="sem-contato" className="font-semibold">
        Sem contato há mais tempo
      </h2>
      <p className="mb-3 text-xs text-muted-foreground">
        Máquinas com agente que não falam com o sistema há mais de 15 minutos.
      </p>
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data && q.data.semContatoHaMaisTempo.length === 0 && (
        <p className="text-muted-foreground">Nenhuma máquina offline no momento.</p>
      )}
      {q.data && q.data.semContatoHaMaisTempo.length > 0 && (
        <ul className="flex flex-col divide-y divide-border">
          {q.data.semContatoHaMaisTempo.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0">
                <Link to={`/maquinas/${m.id}`} className="font-medium break-words">
                  {m.nome}
                </Link>
                <span className="block truncate text-xs text-muted-foreground">
                  {m.clienteNome}
                </span>
              </span>
              <span className="tabular text-xs text-muted-foreground">
                {tempoDesde(m.ultimoContatoEm)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
