import { NFO_ZIP_MAXIMO_ARQUIVOS, type NfoDoCliente } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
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
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const q = useQuery({
    queryKey: ['nfo-cliente', clienteId],
    queryFn: () => api<NfoDoCliente[]>(`/api/clientes/${clienteId}/nfo`),
    refetchInterval: 15_000,
  });

  // Only files that are still on the list can be marked (the list refreshes by itself and files expire).
  const marcadosAgora = (q.data ?? []).filter((n) => marcados.has(n.id));
  const todos = q.data !== undefined && q.data.length > 0 && marcadosAgora.length === q.data.length;
  const demais = marcadosAgora.length > NFO_ZIP_MAXIMO_ARQUIVOS;
  const alternar = (id: string, marcar: boolean) =>
    setMarcados((antes) => {
      const depois = new Set(antes);
      if (marcar) depois.add(id);
      else depois.delete(id);
      return depois;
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
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <Button
              variante="secundario"
              tamanho="pequeno"
              onClick={() => setMarcados(todos ? new Set() : new Set(q.data.map((n) => n.id)))}
            >
              {todos ? 'Desmarcar todos' : 'Marcar todos'}
            </Button>
            {marcadosAgora.length > 0 && (
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-muted-foreground">
                  {marcadosAgora.length}{' '}
                  {marcadosAgora.length === 1 ? 'arquivo marcado' : 'arquivos marcados'}
                </span>
                {demais ? (
                  <span className="text-sm text-[var(--status-atrasado-fg)]">
                    Marque no máximo {NFO_ZIP_MAXIMO_ARQUIVOS} por vez.
                  </span>
                ) : (
                  <a
                    className="inline-flex min-h-11 items-center rounded-control bg-accent px-3 text-sm font-medium text-accent-foreground no-underline hover:bg-accent-hover sm:min-h-9"
                    href={`/api/clientes/${clienteId}/nfo/zip?ids=${marcadosAgora.map((n) => n.id).join(',')}`}
                    rel="noreferrer"
                    download
                  >
                    Baixar marcados (.zip)
                  </a>
                )}
              </span>
            )}
          </div>
        )}
        {q.data && q.data.length > 0 && (
          <ul className="flex flex-col divide-y divide-border">
            {q.data.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center gap-2 py-2">
                <label className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center">
                  <input
                    type="checkbox"
                    checked={marcados.has(n.id)}
                    onChange={(e) => alternar(n.id, e.target.checked)}
                    aria-label={`Marcar o arquivo de ${n.maquinaNome}`}
                  />
                </label>
                <span className="min-w-0 flex-1">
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
