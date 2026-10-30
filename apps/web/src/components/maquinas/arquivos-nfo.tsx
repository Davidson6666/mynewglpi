import type { NfoDaMaquina } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { Alerta } from '@/components/ui/alerta';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { tem, useSessao } from '@/lib/sessao';
import type { MaquinaFicha } from '@/lib/tipos';
import { formatarDataHora } from '@/lib/utils';
import { formatarBytes } from '@/components/maquinas/especificacoes';

/**
 * The msinfo32 files (.nfo) the agent sent for this machine (David, 2026-10-30). Only people with the permission `baixar_nfo` see
 * this block; the server repeats the rule and writes every download to the audit. The file carries things that are not for the
 * customer, so the warning is always on screen.
 */
export function ArquivosNfo({ m }: { m: MaquinaFicha }) {
  const { data: eu } = useSessao();
  const pode = eu ? tem(eu, 'baixar_nfo') : false;
  const q = useQuery({
    queryKey: ['nfo', m.id],
    queryFn: () => api<NfoDaMaquina[]>(`/api/maquinas/${m.id}/nfo`),
    enabled: pode,
    // A file arrives minutes after the request: the list looks again by itself.
    refetchInterval: 15_000,
  });
  if (!pode) return null;

  return (
    <section aria-labelledby="arquivos-nfo" className="rounded-card border border-border p-4">
      <h3 id="arquivos-nfo" className="mb-2 font-semibold">
        Arquivos msinfo32
      </h3>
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
            Nenhum arquivo ainda. Use &ldquo;Gerar arquivo msinfo32 (.nfo)&rdquo; acima: ele chega
            aqui em alguns minutos.
          </p>
        )}
        {q.data && q.data.length > 0 && (
          <ul className="flex flex-col divide-y divide-border">
            {q.data.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span className="block font-medium break-words">
                    {formatarDataHora(n.geradoEm)}
                  </span>
                  <span className="block text-xs text-muted-foreground break-words">
                    {[n.pedidoPor && `pedido por ${n.pedidoPor}`, formatarBytes(n.tamanhoBytes)]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <a
                  className="inline-flex min-h-11 items-center rounded-control border border-border px-3 text-sm font-medium"
                  href={`/api/maquinas/${m.id}/nfo/${n.id}/arquivo`}
                  rel="noreferrer"
                  download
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
