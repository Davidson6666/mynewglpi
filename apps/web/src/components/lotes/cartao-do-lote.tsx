import {
  ROTULO_AJUSTE,
  ROTULO_ESTADO_LOTE,
  ROTULO_ESTADO_MAQUINA_LOTE,
  ROTULO_MOTIVO_PULO,
  TEXTO_DO_RESULTADO_AJUSTE,
  fraseDoLote,
  fraseDoLoteConfere,
  loteExigeFrase,
  type EstadoLote,
  type EstadoMaquinaLote,
  type LoteDeAjustes,
  type MaquinaDoLote,
} from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { classeInput } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { formatarDataHora } from '@/lib/utils';

/** A batch moves on its own while it has a machine in the queue or at work: the screen asks again every few seconds. */
export const ATUALIZA_A_CADA_MS = 5000;
export const loteAtivo = (l: Pick<LoteDeAjustes, 'estado'>) => l.estado === 'na_fila' || l.estado === 'em_andamento';

const COR_DO_LOTE: Record<EstadoLote, string> = {
  na_fila: 'bg-[var(--status-aguardando-bg)] text-[var(--status-aguardando-fg)]',
  em_andamento: 'bg-[var(--status-resolvido-bg)] text-[var(--status-resolvido-fg)]',
  concluido: 'bg-[var(--status-fechado-bg)] text-[var(--status-fechado-fg)]',
  cancelado: 'bg-[var(--status-fechado-bg)] text-[var(--status-fechado-fg)]',
};

/** The counters of the card, in the order of the life of a machine in the batch. */
const CONTADORES: [EstadoMaquinaLote, string][] = [
  ['na_fila', 'Na fila'],
  ['em_andamento', 'Em andamento'],
  ['concluida', 'Concluídas'],
  ['pulada', 'Puladas'],
  ['falhou', 'Com falha'],
  ['cancelada', 'Canceladas'],
];

function textoDaMaquina(m: MaquinaDoLote, total: number): string | null {
  if (m.estado === 'pulada' && m.motivoPulo) return ROTULO_MOTIVO_PULO[m.motivoPulo];
  if (m.estado === 'falhou') {
    const quando = m.ajusteAtual ? `Parou em “${ROTULO_AJUSTE[m.ajusteAtual]}”: ` : '';
    return `${quando}${TEXTO_DO_RESULTADO_AJUSTE[m.motivoFalha ?? ''] ?? 'O ajuste não deu certo nesta máquina.'}`;
  }
  if (m.estado === 'em_andamento' && m.ajusteAtual) return `Ajuste ${m.posicaoAtual + 1} de ${total}: ${ROTULO_AJUSTE[m.ajusteAtual]}`;
  return null;
}

/** One batch: the counters, the machines (when opened) and the two buttons of who may write. */
export function CartaoDoLote({ lote, pode }: { lote: LoteDeAjustes; pode: boolean }) {
  const [aberto, setAberto] = useState(false);
  const [acao, setAcao] = useState<'cancelar' | 'refazer' | null>(null);
  const [digitada, setDigitada] = useState('');

  const detalhe = useQuery({
    queryKey: ['lote-ajustes', lote.id],
    queryFn: () => api<LoteDeAjustes>(`/api/lotes-ajustes/${lote.id}`),
    enabled: aberto,
    refetchInterval: loteAtivo(lote) ? ATUALIZA_A_CADA_MS : false,
  });

  const fechar = () => {
    setAcao(null);
    setDigitada('');
  };
  const atualizar = [['lotes-ajustes'], ['lote-ajustes', lote.id]];
  const cancelar = useEnvio(() => api<LoteDeAjustes>(`/api/lotes-ajustes/${lote.id}/cancelar`, { corpo: {} }), atualizar, fechar);
  const refazer = useEnvio((frase: string | null) => api<LoteDeAjustes>(`/api/lotes-ajustes/${lote.id}/refazer`, { corpo: frase ? { frase } : {} }), atualizar, fechar);

  const aRefazer = lote.contagens.pulada + lote.contagens.falhou;
  const exigeFrase = loteExigeFrase(lote.ajustes, lote.acao);
  const fraseCerta = !exigeFrase || fraseDoLoteConfere(digitada, aRefazer);
  const verbo = lote.acao === 'aplicar' ? 'Aplicar' : 'Desfazer';

  return (
    <li data-testid="cartao-lote" className="rounded-card border border-border bg-background p-3">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="min-w-0 break-words">{lote.clienteNome}</strong>
        <span className={`rounded-control px-1.5 py-0.5 text-xs font-medium ${COR_DO_LOTE[lote.estado]}`}>{ROTULO_ESTADO_LOTE[lote.estado]}</span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {verbo} {lote.ajustes.length} {lote.ajustes.length === 1 ? 'ajuste' : 'ajustes'} · lançado em {formatarDataHora(lote.criadoEm)}
        {lote.encerradoEm ? ` · terminou em ${formatarDataHora(lote.encerradoEm)}` : ''}
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3 lg:grid-cols-6">
        {CONTADORES.map(([estado, rotulo]) => (
          <div key={estado} className="rounded-control bg-muted px-2 py-1.5">
            <dt className="text-xs text-muted-foreground">{rotulo}</dt>
            <dd className="tabular text-base font-semibold">{lote.contagens[estado]}</dd>
          </div>
        ))}
      </dl>
      <details className="mt-2 text-xs text-muted-foreground">
        <summary className="w-fit cursor-pointer text-foreground underline underline-offset-2">Ver ajustes do lote</summary>
        <p className="mt-1 break-words">{lote.ajustes.map((a) => ROTULO_AJUSTE[a]).join(' · ')}</p>
      </details>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button variante="secundario" tamanho="pequeno" aria-expanded={aberto} onClick={() => setAberto(!aberto)}>
          {aberto ? 'Esconder máquinas' : 'Ver máquinas'}
        </Button>
        {pode && loteAtivo(lote) && (
          <Button variante="secundario" tamanho="pequeno" onClick={() => setAcao('cancelar')}>
            Cancelar lote
          </Button>
        )}
        {pode && aRefazer > 0 && (
          <Button variante="secundario" tamanho="pequeno" onClick={() => setAcao('refazer')}>
            Refazer puladas e com falha
          </Button>
        )}
      </div>

      {aberto && (
        <div className="mt-3">
          {detalhe.isPending && <p className="text-sm text-muted-foreground">Carregando máquinas…</p>}
          {detalhe.isError && <Alerta tipo="erro">{mensagemDeErro(detalhe.error)}</Alerta>}
          {detalhe.data?.maquinas && (
            <ul className="flex flex-col divide-y divide-border">
              {detalhe.data.maquinas.map((m) => {
                const texto = textoDaMaquina(m, lote.ajustes.length);
                return (
                  <li key={m.maquinaId} className="py-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 break-words font-medium">{m.maquinaNome}</span>
                      <span className="text-xs font-medium">{ROTULO_ESTADO_MAQUINA_LOTE[m.estado]}</span>
                    </div>
                    {texto && <p className="break-words text-xs text-muted-foreground">{texto}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <Dialogo aberto={acao === 'cancelar'} aoFechar={fechar} titulo="Cancelar este lote?">
        <div className="flex flex-col gap-4">
          <p>
            As máquinas que ainda não terminaram saem do lote. Ajuste que uma máquina já recebeu continua aplicado, e o pedido que já está com o agente segue o seu
            prazo.
          </p>
          {cancelar.erroGeral && <Alerta tipo="erro">{mensagemDeErro(cancelar.erroGeral)}</Alerta>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variante="secundario" onClick={fechar}>
              Voltar
            </Button>
            <Button carregando={cancelar.isPending} onClick={() => cancelar.mutate(undefined)}>
              Cancelar lote
            </Button>
          </div>
        </div>
      </Dialogo>

      <Dialogo aberto={acao === 'refazer'} aoFechar={fechar} titulo="Refazer puladas e com falha?">
        <div className="flex flex-col gap-4">
          <p>
            Um lote novo leva {aRefazer} {aRefazer === 1 ? 'máquina' : 'máquinas'} (as puladas e as que falharam), com os mesmos ajustes. O lote de agora fica como está.
          </p>
          {exigeFrase && (
            <div className="flex flex-col gap-1">
              <span className="text-sm">Há ajuste avançado ou sem desfazer na lista. Para confirmar, digite:</span>
              <strong className="break-words text-sm">{fraseDoLote(aRefazer)}</strong>
              <input aria-label="Frase de confirmação" value={digitada} onChange={(e) => setDigitada(e.target.value)} className={classeInput} autoComplete="off" />
            </div>
          )}
          {refazer.erroGeral && <Alerta tipo="erro">{mensagemDeErro(refazer.erroGeral)}</Alerta>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variante="secundario" onClick={fechar}>
              Voltar
            </Button>
            <Button disabled={!fraseCerta} carregando={refazer.isPending} onClick={() => refazer.mutate(exigeFrase ? digitada : null)}>
              Refazer lote
            </Button>
          </div>
        </div>
      </Dialogo>
    </li>
  );
}
