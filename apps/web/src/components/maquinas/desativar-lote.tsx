import type { ResultadoDoLote } from '@glpi/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/dialogo';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import type { MaquinaResumo } from '@/lib/tipos';

/**
 * "Desativar" for the machines marked in the list (David, 2026-10-30): the same as deactivating them one by one on their own page.
 * The confirmation says how many, and the result names the ones that could not be deactivated (already off, not found).
 */
export function DesativarEmLote({
  marcadas,
  aoConcluir,
}: {
  marcadas: MaquinaResumo[];
  aoConcluir: () => void;
}) {
  const [confirmando, setConfirmando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoDoLote | null>(null);
  const qc = useQueryClient();
  // The list is refreshed only when the result is closed: the machines leave it, and the bar (with this dialog) would go with them.
  const envio = useEnvio(
    () =>
      api<ResultadoDoLote>('/api/maquinas/desativar-lote', {
        corpo: { maquinaIds: marcadas.map((m) => m.id) },
      }),
    [],
  );
  const nomes = new Map(marcadas.map((m) => [m.id, m.nome]));
  const n = marcadas.length;
  const recusadas = resultado?.itens.filter((i) => !i.ok) ?? [];
  const feitas = (resultado?.itens.length ?? 0) - recusadas.length;

  const fechar = () => {
    const tinhaResultado = resultado !== null;
    setConfirmando(false);
    setResultado(null);
    envio.reset();
    if (tinhaResultado) {
      void qc.invalidateQueries({ queryKey: ['maquinas'] });
      aoConcluir();
    }
  };

  return (
    <>
      <Button
        variante="destrutivo"
        tamanho="pequeno"
        onClick={() => {
          envio.reset();
          setConfirmando(true);
        }}
      >
        Desativar
      </Button>

      <Dialogo
        aberto={confirmando || resultado !== null}
        aoFechar={fechar}
        titulo={
          resultado
            ? 'Desativar máquinas: resultado'
            : `Desativar ${n} ${n === 1 ? 'máquina' : 'máquinas'}?`
        }
      >
        {!resultado && (
          <div className="flex flex-col gap-4">
            <p>
              {n === 1 ? 'A máquina sai' : 'As máquinas saem'} das listas e da busca. O histórico
              continua guardado e dá para reativar depois (marque “Mostrar desativadas”).
            </p>
            {n <= 8 && (
              <ul className="list-disc pl-5 text-sm text-muted-foreground">
                {marcadas.map((m) => (
                  <li key={m.id} className="break-words">
                    {m.nome}
                  </li>
                ))}
              </ul>
            )}
            {envio.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variante="secundario" onClick={fechar}>
                Cancelar
              </Button>
              <Button
                variante="destrutivo"
                carregando={envio.isPending}
                onClick={() =>
                  envio.mutate(undefined, {
                    onSuccess: (r) => {
                      setConfirmando(false);
                      setResultado(r);
                    },
                  })
                }
              >
                Desativar {n} {n === 1 ? 'máquina' : 'máquinas'}
              </Button>
            </div>
          </div>
        )}
        {resultado && (
          <div className="flex flex-col gap-4">
            <Alerta tipo={recusadas.length === 0 ? 'sucesso' : 'aviso'}>
              {feitas} {feitas === 1 ? 'máquina desativada' : 'máquinas desativadas'}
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
