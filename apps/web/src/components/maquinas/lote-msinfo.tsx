import {
  ACOES_EM_LOTE,
  EXPLICACAO_ACAO_REMOTA,
  ROTULO_ACAO_REMOTA,
  type ResultadoDoLote,
} from '@glpi/shared';
import { useState } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { DesativarEmLote } from '@/components/maquinas/desativar-lote';
import { TrocarPapel } from '@/components/maquinas/trocar-papel';
import { BotaoFazerOrcamento } from '@/components/orcamentos/fazer-orcamento';
import { Dialogo } from '@/components/ui/dialogo';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import type { MaquinaResumo } from '@/lib/tipos';

// The wallpaper batch has its own window (the image and the style are chosen first): it is not one of the plain buttons of the bar.
type AcaoEmLote = Exclude<(typeof ACOES_EM_LOTE)[number], 'papel_de_parede_aplicar'>;

/** The plain buttons of the bar, in the order of ACOES_EM_LOTE. */
const ACOES_SIMPLES = ACOES_EM_LOTE.filter((a): a is AcaoEmLote => a !== 'papel_de_parede_aplicar');

/** The batch actions in the order of the bar, with the short label of each button. */
const BOTAO: Record<AcaoEmLote, string> = {
  gerar_nfo: 'Gerar arquivo msinfo32',
  correcao_rapida: 'Correção rápida',
  correcao_profunda: 'Correção profunda',
  windows_update_buscar: 'Buscar atualizações',
  medir_temperatura: 'Medir temperatura',
};

/**
 * The bar of the batch (David, 2026-10-30): with machines marked in the list, one button asks for the msinfo32 file of each of
 * them. Since 2026-11-05 the quick and the deep repair, the update scan and the temperature reading go in a batch too; a restart, a
 * network reset, a service or an uninstall never do. The result says what happened to each machine: the ones that were refused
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
  /** May ask for remote actions (the msinfo32 file, the repairs). */
  podeGerar: boolean;
  /** May register machines (deactivate them). */
  podeDesativar: boolean;
  /** May make upgrade quotes. */
  podeOrcar?: boolean;
}) {
  // The action being confirmed, and the one the result on screen belongs to.
  const [acao, setAcao] = useState<AcaoEmLote | null>(null);
  const [feita, setFeita] = useState<{ acao: AcaoEmLote; resultado: ResultadoDoLote } | null>(null);
  // The wallpaper has its own window (the picture and the style are chosen first).
  const [papel, setPapel] = useState(false);
  const pedir = useEnvio(
    (a: AcaoEmLote) =>
      api<ResultadoDoLote>('/api/acoes-remotas/lote', {
        corpo: { acao: a, maquinaIds: marcadas.map((m) => m.id) },
      }),
    [['maquinas']],
    undefined,
  );
  const nomes = new Map(marcadas.map((m) => [m.id, m.nome]));
  const n = marcadas.length;
  const maquinas = `${n} ${n === 1 ? 'máquina' : 'máquinas'}`;
  const fechar = () => {
    if (feita) {
      setFeita(null);
      aoLimpar();
    }
    setAcao(null);
    pedir.reset();
  };

  if (n === 0 && !feita) return null;
  const resultado = feita?.resultado ?? null;
  const aceitas = resultado?.itens.filter((i) => i.ok).length ?? 0;
  const recusadas = resultado?.itens.filter((i) => !i.ok) ?? [];
  const rotulo = (a: AcaoEmLote) =>
    a === 'gerar_nfo' ? 'Arquivo msinfo32' : ROTULO_ACAO_REMOTA[a];
  const titulo = feita
    ? `${rotulo(feita.acao)}: resultado do pedido`
    : acao === 'gerar_nfo'
      ? `Gerar o arquivo msinfo32 de ${maquinas}?`
      : acao
        ? `${ROTULO_ACAO_REMOTA[acao]} em ${maquinas}?`
        : '';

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
          {podeGerar &&
            ACOES_SIMPLES.map((a) => (
              <Button
                key={a}
                tamanho="pequeno"
                variante={a === 'gerar_nfo' ? 'primario' : 'secundario'}
                onClick={() => {
                  pedir.reset();
                  setAcao(a);
                }}
              >
                {BOTAO[a]}
              </Button>
            ))}
          {podeGerar && (
            <Button tamanho="pequeno" variante="secundario" onClick={() => setPapel(true)}>
              Trocar papel de parede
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

      {papel && (
        <TrocarPapel
          maquinas={marcadas.map((m) => ({ id: m.id, nome: m.nome, clienteId: m.clienteId }))}
          aoFechar={() => setPapel(false)}
        />
      )}

      <Dialogo aberto={acao !== null || feita !== null} aoFechar={fechar} titulo={titulo}>
        {!feita && acao && (
          <div className="flex flex-col gap-4">
            {acao === 'gerar_nfo' ? (
              <p>
                Cada máquina marcada gera o relatório sozinha e envia ao sistema. Leva de 3 a 12
                minutos em cada uma e não incomoda quem está usando. Os arquivos aparecem na aba
                “Arquivos msinfo32” do cliente.
              </p>
            ) : (
              <p>{EXPLICACAO_ACAO_REMOTA[acao]}</p>
            )}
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
                  pedir.mutate(acao, {
                    onSuccess: (r) => {
                      setFeita({ acao, resultado: r });
                      setAcao(null);
                    },
                  })
                }
              >
                Pedir para {maquinas}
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
