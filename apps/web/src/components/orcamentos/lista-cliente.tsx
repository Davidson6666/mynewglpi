import { ROTULO_STATUS_ORCAMENTO, formatarCentavos, type OrcamentoResumo } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { formatarDataHora } from '@/lib/utils';

/** The tab "Orçamentos" of a customer: every quote, newest first. */
export function OrcamentosDoCliente({ clienteId }: { clienteId: string }) {
  const q = useQuery({
    queryKey: ['orcamentos', clienteId],
    queryFn: () => api<OrcamentoResumo[]>(`/api/clientes/${clienteId}/orcamentos`),
  });
  return (
    <section aria-labelledby="orcamentos-cliente" className="rounded-card border border-border p-4">
      <h2 id="orcamentos-cliente" className="mb-2 font-semibold">
        Orçamentos
      </h2>
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data?.length === 0 && (
        <p className="text-muted-foreground">
          Nenhum orçamento ainda. Na aba Máquinas, marque as máquinas e use “Fazer orçamento”.
        </p>
      )}
      {q.data && q.data.length > 0 && (
        <ul className="flex flex-col divide-y divide-border">
          {q.data.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0">
                <Link to={`/orcamentos/${o.id}`} className="block font-medium">
                  Orçamento nº {o.numero}
                </Link>
                <span className="block text-xs text-muted-foreground break-words">
                  {[
                    formatarDataHora(o.criadoEm),
                    o.criadoPor && `por ${o.criadoPor}`,
                    `${o.quantidadeItens} itens`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-0.5 text-sm">
                <span>{ROTULO_STATUS_ORCAMENTO[o.status]}</span>
                <span className="font-semibold tabular-nums">
                  {formatarCentavos(o.totalCentavos)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
