import type { RetencaoInventario } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { tem, useSessao } from '@/lib/sessao';
import { formatarDataHora } from '@/lib/utils';

/**
 * Card of the panel: how long the inventory snapshots are kept and what the latest runs removed (totals only,
 * never any inventory value). The manager sees it; only an administrator runs it, because the removal cannot
 * be undone. The period is PROVISIONAL until the accountant or the lawyer confirms it (docs/retencao.md).
 */
export function CartaoRetencaoInventario() {
  const { data: eu } = useSessao();
  const podeExecutar = eu ? tem(eu, 'gerenciar_configuracoes') : false;
  const [confirmar, setConfirmar] = useState(false);
  const [feito, setFeito] = useState<number | null>(null);
  const q = useQuery({
    queryKey: ['retencao-inventario'],
    queryFn: () => api<RetencaoInventario>('/api/inventario/retencao'),
  });
  const executar = useEnvio(
    () => api<{ removidos: number }>('/api/inventario/retencao', { metodo: 'POST', corpo: {} }),
    [['retencao-inventario']],
    () => setConfirmar(false),
  );

  return (
    <section
      aria-labelledby="titulo-retencao"
      className="rounded-card border border-border bg-background p-4"
    >
      <h2 id="titulo-retencao" className="text-base font-semibold">
        Retenção do inventário
      </h2>
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data && (
        <div className="mt-2 flex flex-col gap-3">
          <p>
            O inventário das máquinas é guardado por{' '}
            <strong className="tabular">{q.data.prazoDias} dias</strong>
            {q.data.provisorio && (
              <span className="ml-2 rounded-control bg-[var(--status-aguardando-bg)] px-1.5 py-0.5 text-xs font-medium text-[var(--status-aguardando-fg)]">
                Provisório
              </span>
            )}
            . A versão mais recente de cada máquina nunca é apagada. O prazo mínimo é de{' '}
            {q.data.minimoDias} dias.
          </p>
          {q.data.provisorio && (
            <p className="text-xs text-muted-foreground">
              Este prazo ainda depende de confirmação com o contador ou advogado.
            </p>
          )}

          <div>
            <h3 className="text-sm font-medium">Últimas execuções</h3>
            {q.data.execucoes.length === 0 ? (
              <p className="text-muted-foreground">Ainda não rodou.</p>
            ) : (
              <ul className="mt-1 flex flex-col divide-y divide-border">
                {q.data.execucoes.map((e) => (
                  <li key={e.quando} className="flex flex-wrap justify-between gap-x-4 py-1.5">
                    <span className="tabular">{formatarDataHora(e.quando)}</span>
                    <span>
                      {e.origem === 'manual' ? 'Manual' : 'Automática'} ·{' '}
                      <strong className="tabular">{e.totalRemovido}</strong>{' '}
                      {e.totalRemovido === 1 ? 'versão removida' : 'versões removidas'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {feito !== null && (
            <Alerta tipo="sucesso">
              {feito === 0
                ? 'Executado: nenhuma versão passou do prazo.'
                : `Executado: ${feito} ${feito === 1 ? 'versão removida' : 'versões removidas'}.`}
            </Alerta>
          )}
          {podeExecutar ? (
            <div>
              <Button variante="secundario" onClick={() => setConfirmar(true)}>
                Executar agora
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Só o administrador pode executar a retenção. A rotina automática roda uma vez por dia.
            </p>
          )}
        </div>
      )}

      <Dialogo
        aberto={confirmar}
        aoFechar={() => setConfirmar(false)}
        titulo="Executar a retenção agora?"
      >
        <div className="flex flex-col gap-3">
          <p>
            As versões do inventário que passaram do prazo de {q.data?.prazoDias} dias serão
            apagadas. A versão mais recente de cada máquina fica. Isso não pode ser desfeito.
          </p>
          {executar.erroGeral && <Alerta tipo="erro">{mensagemDeErro(executar.erroGeral)}</Alerta>}
          <div className="flex flex-wrap gap-2">
            <Button
              variante="destrutivo"
              carregando={executar.isPending}
              onClick={() =>
                executar.mutate(undefined, {
                  onSuccess: (r) => setFeito((r as { removidos: number }).removidos),
                })
              }
            >
              Executar a retenção
            </Button>
            <Button variante="secundario" onClick={() => setConfirmar(false)}>
              Cancelar
            </Button>
          </div>
        </div>
      </Dialogo>
    </section>
  );
}
