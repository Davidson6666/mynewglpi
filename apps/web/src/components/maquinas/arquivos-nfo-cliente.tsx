import type { NfoDoCliente } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { formatarDataHora } from '@/lib/utils';
import { formatarBytes } from '@/components/maquinas/especificacoes';

/**
 * The central list of the msinfo32 files of a customer (David, 2026-10-30): every file of every machine, with the name of the
 * machine beside it, so that 45 machines do not have to be opened one by one. The download goes through the route of the machine,
 * which writes it to the audit. Only people with `baixar_nfo` reach this tab.
 */
export function ArquivosNfoDoCliente({ clienteId }: { clienteId: string }) {
  const q = useQuery({
    queryKey: ['nfo-cliente', clienteId],
    queryFn: () => api<NfoDoCliente[]>(`/api/clientes/${clienteId}/nfo`),
    refetchInterval: 15_000,
  });

  return (
    <section
      aria-labelledby="arquivos-nfo-cliente"
      className="rounded-card border border-border p-4"
    >
      <h2 id="arquivos-nfo-cliente" className="mb-2 font-semibold">
        Arquivos msinfo32
      </h2>
      <Alerta tipo="aviso">
        O arquivo traz programas em execução, variáveis de ambiente e nomes de usuários. Entregue só
        a quem pediu e apague depois.
      </Alerta>
      <div className="mt-3">
        {q.isPending && <Carregando />}
        {q.isError && (
          <ErroAoCarregar
            mensagem={mensagemDeErro(q.error)}
            tentarDeNovo={() => void q.refetch()}
          />
        )}
        {q.data?.length === 0 && (
          <p className="text-muted-foreground">
            Nenhum arquivo ainda. Na aba Máquinas, marque as máquinas e use “Gerar arquivo
            msinfo32”.
          </p>
        )}
        {q.data && q.data.length > 0 && (
          <ul className="flex flex-col divide-y divide-border">
            {q.data.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <Link
                    to={`/maquinas/${n.maquinaId}`}
                    className="block font-medium break-words no-underline hover:underline"
                  >
                    {n.maquinaNome}
                  </Link>
                  <span className="block text-xs text-muted-foreground break-words">
                    {[
                      formatarDataHora(n.geradoEm),
                      n.pedidoPor && `pedido por ${n.pedidoPor}`,
                      formatarBytes(n.tamanhoBytes),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <a
                  className="inline-flex min-h-11 items-center rounded-control border border-border px-3 text-sm font-medium"
                  href={`/api/maquinas/${n.maquinaId}/nfo/${n.id}/arquivo`}
                  rel="noreferrer"
                  download
                  aria-label={`Baixar o arquivo de ${n.maquinaNome}`}
                >
                  Baixar
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
