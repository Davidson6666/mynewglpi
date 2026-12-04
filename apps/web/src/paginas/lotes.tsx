import type { LoteDeAjustes } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { CartaoDoLote, ATUALIZA_A_CADA_MS, loteAtivo } from '@/components/lotes/cartao-do-lote';
import { NovoLote } from '@/components/lotes/novo-lote';
import { Pacotes } from '@/components/lotes/pacotes';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { tem, useSessao } from '@/lib/sessao';

/**
 * "Lotes de ajustes": apply or undo a package of Windows tweaks on up to 100 machines of one customer. The server keeps the queue
 * (one action per machine at a time) and this screen only shows how it is going. Desenho: docs/superpowers/specs/2026-12-04-lote-de-ajustes-design.md.
 */
export function Lotes() {
  const { data: eu } = useSessao();
  const pode = eu ? tem(eu, 'aplicar_ajustes') : false;
  const [novo, setNovo] = useState(false);
  const q = useQuery({
    queryKey: ['lotes-ajustes'],
    queryFn: () => api<LoteDeAjustes[]>('/api/lotes-ajustes'),
    refetchInterval: (consulta) => (consulta.state.data?.some(loteAtivo) ? ATUALIZA_A_CADA_MS : false),
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Lotes de ajustes</h1>
        {pode && <Button onClick={() => setNovo(true)}>Novo lote</Button>}
      </div>
      <p className="max-w-prose text-sm text-muted-foreground">
        Aplique ou desfaça um pacote de ajustes do Windows em várias máquinas de um cliente de uma vez. O servidor cuida da fila: uma máquina por vez recebe um ajuste, e você pode fechar
        esta tela.
      </p>

      <section aria-labelledby="titulo-lotes" className="rounded-card border border-border bg-background p-4">
        <h2 id="titulo-lotes" className="text-base font-semibold">
          Lotes
        </h2>
        {q.isPending && <Carregando />}
        {q.isError && <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />}
        {q.data && q.data.length === 0 && <p className="mt-2 text-sm text-muted-foreground">Nenhum lote ainda.</p>}
        {q.data && q.data.length > 0 && (
          <ul className="mt-3 flex flex-col gap-3">
            {q.data.map((l) => (
              <CartaoDoLote key={l.id} lote={l} pode={pode} />
            ))}
          </ul>
        )}
      </section>

      <Pacotes pode={pode} />

      <Dialogo aberto={novo} aoFechar={() => setNovo(false)} titulo="Novo lote">
        <NovoLote aoFechar={() => setNovo(false)} />
      </Dialogo>
    </div>
  );
}
