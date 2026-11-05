import type { ResultadoDoLote } from '@glpi/shared';
import { useState } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { DesativarEmLote } from '@/components/maquinas/desativar-lote';
import { BotaoFazerOrcamento } from '@/components/orcamentos/fazer-orcamento';
import { Dialogo } from '@/components/ui/dialogo';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import type { MaquinaResumo } from '@/lib/tipos';

/**
 * The bar of the batch (David, 2026-10-30): with machines marked in the list, one button asks for the msinfo32 file of each of
 * them. Only the file goes in a batch (never a restart). The result says what happened to each machine: the ones that were refused
 * (offline, already busy) are named with the reason and never stop the others.
 */
export function BarraDoLote({
  marcadas,
  aoLimpar,
  podeGerar,
  podeDesativar,
  podeOrcar = false,
}: {
  marcadas: MaquinaResumo[];
  aoLimpar: () => void;
  /** May ask for remote actions (the msinfo32 file). */
  podeGerar: boolean;
  /** May register machines (deactivate them). */
  podeDesativar: boolean;
  /** May make upgrade quotes. */
  podeOrcar?: boolean;
}) {
  const [confirmando, setConfirmando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoDoLote | null>(null);
  const pedir = useEnvio(
    () =>
      api<ResultadoDoLote>('/api/acoes-remotas/lote', {
        corpo: { acao: 'gerar_nfo', maquinaIds: marcadas.map((m) => m.id) },
      }),
    [['maquinas']],
    undefined,
  );
  const nomes = new Map(marcadas.map((m) => [m.id, m.nome]));
  const n = marcadas.length;
  const fechar = () => {
    setConfirmando(false);
    if (resultado) {
      setResultado(null);
      aoLimpar();
    }
    pedir.reset();
  };

  if (n === 0 && !resultado) return null;
  const aceitas = resultado?.itens.filter((i) => i.ok).length ?? 0;
  const recusadas = resultado?.itens.filter((i) => !i.ok) ?? [];

  return (
    <>
      <div
        role="region"
        aria-label="Ações nas máquinas marcadas"
        className="sticky bottom-3 z-10 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-card border border-border bg-background p-3 shadow-lg"
      >
        <p className="font-medium">
          {n} {n === 1 ? 'máquina marcada' : 'máquinas marcadas'}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variante="secundario" tamanho="pequeno" onClick={aoLimpar}>
            Desmarcar
          </Button>
          {podeGerar && (
            <Button
              tamanho="pequeno"
              onClick={() => {
                pedir.reset();
                setConfirmando(true);
              }}
            >
              Gerar arquivo msinfo32
            </Button>
          )}
          {podeOrcar && marcadas[0] && (
            <BotaoFazerOrcamento
              tamanho="pequeno"
              clienteId={marcadas[0].clienteId}
              maquinaIds={marcadas.map((m) => m.id)}
            />
          )}
          {podeDesativar && <DesativarEmLote marcadas={marcadas} aoConcluir={aoLimpar} />}
        </div>
      </div>

      <Dialogo
        aberto={confirmando || resultado !== null}
        aoFechar={fechar}
        titulo={
          resultado
            ? 'Arquivo msinfo32: resultado do pedido'
            : `Gerar o arquivo msinfo32 de ${n} ${n === 1 ? 'máquina' : 'máquinas'}?`
        }
      >
        {!resultado && (
          <div className="flex flex-col gap-4">
            <p>
              Cada máquina marcada gera o relatório sozinha e envia ao sistema. Leva de 3 a 12
              minutos em cada uma e não incomoda quem está usando. Os arquivos aparecem na aba
              “Arquivos msinfo32” do cliente.
            </p>
            <p className="text-xs text-muted-foreground">
              Máquinas offline ou que já estão fazendo uma ação são puladas, e você vê o motivo no
              final.
            </p>
            {pedir.erroGeral && <Alerta tipo="erro">{mensagemDeErro(pedir.erroGeral)}</Alerta>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variante="secundario" onClick={fechar}>
                Cancelar
              </Button>
              <Button
                carregando={pedir.isPending}
                onClick={() =>
                  pedir.mutate(undefined, {
                    onSuccess: (r) => {
                      setConfirmando(false);
                      setResultado(r);
                    },
                  })
                }
              >
                Pedir para {n} {n === 1 ? 'máquina' : 'máquinas'}
              </Button>
            </div>
          </div>
        )}
        {resultado && (
          <div className="flex flex-col gap-4">
            <Alerta tipo={recusadas.length === 0 ? 'sucesso' : 'aviso'}>
              {aceitas} {aceitas === 1 ? 'máquina recebeu' : 'máquinas receberam'} o pedido
              {recusadas.length > 0 && ` e ${recusadas.length} não`}.
            </Alerta>
            {recusadas.length > 0 && (
              <ul className="flex flex-col divide-y divide-border">
                {recusadas.map((i) => (
                  <li key={i.maquinaId} className="py-2">
                    <span className="block font-medium break-words">
                      {nomes.get(i.maquinaId) ?? 'Máquina'}
                    </span>
                    <span className="block text-xs text-muted-foreground break-words">
                      {i.texto}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex justify-end">
              <Button onClick={fechar}>Fechar</Button>
            </div>
          </div>
        )}
      </Dialogo>
    </>
  );
}
