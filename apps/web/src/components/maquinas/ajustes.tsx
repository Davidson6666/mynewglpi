import {
  AJUSTES_QUE_REINICIAM,
  AJUSTES_SEM_DESFAZER,
  CLASSE_AJUSTE,
  EXPLICACAO_AJUSTE,
  FRASE_CONFIRMACAO_AJUSTE,
  ROTULO_AJUSTE,
  ROTULO_ESTADO_AJUSTE,
  TEXTO_DO_RESULTADO_AJUSTE,
  type AcaoRemotaDaMaquina,
  type AjusteDaMaquina,
  type EstadoAjuste,
  type IdDeAjuste,
} from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { tem, useSessao } from '@/lib/sessao';
import type { MaquinaFicha } from '@/lib/tipos';
import { formatarDataHora } from '@/lib/utils';
import { usePodeMexer } from './acoes-do-inventario';
import { CATEGORIAS } from './ajustes-categorias';
import { esperarResposta, sequenciaDoLote, type AcaoDeAjuste } from './ajustes-em-lote';
import { contarAplicados, filtrarIds, type FiltroDeEstado } from './ajustes-filtro';

// The Windows tweaks of a machine (David, 2026-11-19 and 2026-11-21; docs/superpowers/specs/2026-11-21-tela-de-ajustes-como-o-christitus.md).
// Layout of the reference tool: categories in columns, a checkbox per tweak, and "Run Tweaks" / "Undo
// Selected Tweaks" at the bottom. Nothing is sent before the confirmation lists every marked tweak; the batch goes one request per tweak,
// in order, and stops at the first failure.

const COR_DO_ESTADO: Record<EstadoAjuste, string> = {
  aplicado: 'border-emerald-600/40 bg-emerald-600/10 text-emerald-800 dark:text-emerald-300',
  nao_aplicado: 'border-border bg-muted text-muted-foreground',
  parcial: 'border-amber-600/40 bg-amber-600/10 text-amber-800 dark:text-amber-300',
  desconhecido: 'border-border bg-muted text-muted-foreground',
};

/** A failure of the batch that already carries the sentence for the person (the code the agent reported, or the wait that ran out). */
class FalhaDoLote extends Error {}

function SeloDoEstado({ estado }: { estado: EstadoAjuste }) {
  return (
    <span className={`inline-block rounded border px-2 py-0.5 text-xs font-medium ${COR_DO_ESTADO[estado]}`}>
      {ROTULO_ESTADO_AJUSTE[estado]}
    </span>
  );
}

function Caixinha({
  id,
  marcado,
  disabled,
  aoMudar,
}: {
  id: IdDeAjuste;
  marcado: boolean;
  disabled: boolean;
  aoMudar: (marcado: boolean) => void;
}) {
  return (
    <input
      type="checkbox"
      className="mt-1 size-4 shrink-0"
      checked={marcado}
      disabled={disabled}
      aria-label={ROTULO_AJUSTE[id]}
      onChange={(e) => aoMudar(e.target.checked)}
    />
  );
}

export function AbaAjustes({ m }: { m: MaquinaFicha }) {
  const { data: eu } = useSessao();
  const { pode, online } = usePodeMexer(m);
  const podeAplicar = pode && (eu ? tem(eu, 'aplicar_ajustes') : false);
  const [marcados, setMarcados] = useState<IdDeAjuste[]>([]);
  const [busca, setBusca] = useState('');
  const [filtroDeEstado, setFiltroDeEstado] = useState<FiltroDeEstado>('todos');
  const [confirmando, setConfirmando] = useState<AcaoDeAjuste | null>(null);
  const [digitado, setDigitado] = useState('');
  const [progresso, setProgresso] = useState<{ feitos: number; total: number } | null>(null);
  const [falha, setFalha] = useState<{ alvo: IdDeAjuste; mensagem: string } | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const lista = useQuery({
    queryKey: ['ajustes', m.id],
    queryFn: () => api<AjusteDaMaquina[]>(`/api/maquinas/${m.id}/ajustes`),
    refetchInterval: 20_000,
  });

  if (m.agenteLegado) {
    return <Alerta tipo="info">Esta máquina usa o agente legado, que só faz inventário. Ajustes não existem nela.</Alerta>;
  }
  if (lista.isPending) return <Carregando />;
  if (lista.isError)
    return <ErroAoCarregar mensagem={mensagemDeErro(lista.error)} tentarDeNovo={() => void lista.refetch()} />;

  const porId = new Map(lista.data.map((a) => [a.id, a]));
  const estadoDe = (id: IdDeAjuste) => porId.get(id)?.estado ?? 'desconhecido';
  const filtro = { busca, estado: filtroDeEstado };
  const colunas = CATEGORIAS.map((cat) => ({
    cat,
    visiveis: filtrarIds(cat.ids, filtro, (id) => ROTULO_AJUSTE[id], estadoDe),
    aplicados: contarAplicados(cat.ids, estadoDe),
  }));
  const nadaAchado = colunas.every((c) => c.visiveis.length === 0);
  // The batch and its confirmation follow the order of the screen, not the order of the clicks.
  const ordemDaTela = CATEGORIAS.flatMap((c) => c.ids);
  const emOrdem = [...marcados].sort((a, b) => ordemDaTela.indexOf(a) - ordemDaTela.indexOf(b));
  const alternar = (id: IdDeAjuste, sim: boolean) =>
    setMarcados((atual) => (sim ? [...atual.filter((x) => x !== id), id] : atual.filter((x) => x !== id)));

  /** Sends the marked tweaks one by one, in the order of the screen; stops at the first failure. */
  async function executar(acao: AcaoDeAjuste) {
    const pedidos = sequenciaDoLote(emOrdem, acao);
    setConfirmando(null);
    setDigitado('');
    setFalha(null);
    setAviso(null);
    setProgresso({ feitos: 0, total: pedidos.length });
    for (let i = 0; i < pedidos.length; i++) {
      const p = pedidos[i]!;
      try {
        const { id } = await api<{ id: string }>(`/api/maquinas/${m.id}/acoes`, {
          corpo: { acao: p.acao, alvo: p.alvo },
        });
        // One pending action per machine: wait for the answer before the next request. A removal or an optional feature can take many
        // minutes, so the wait goes up to 35 (the same time the server keeps the machine busy for a tweak).
        let ultima: AcaoRemotaDaMaquina | undefined;
        const estado = await esperarResposta(
          async () => {
            const hist = await api<AcaoRemotaDaMaquina[]>(`/api/maquinas/${m.id}/acoes`);
            ultima = hist.find((a) => a.id === id);
            return ultima?.estado ?? 'aguardando';
          },
          { espera: () => new Promise((r) => setTimeout(r, 3000)), tentativas: 700 },
        );
        if (estado !== 'concluida') {
          const codigo = ultima?.codigoResultado ?? '';
          throw new FalhaDoLote(
            estado === null
              ? 'A máquina não respondeu a tempo.'
              : (TEXTO_DO_RESULTADO_AJUSTE[codigo] ??
                  (estado === 'recusada' ? 'A máquina recusou o pedido.' : 'O pedido não deu certo na máquina.')),
          );
        }
      } catch (e) {
        setFalha({ alvo: p.alvo as IdDeAjuste, mensagem: e instanceof FalhaDoLote ? e.message : mensagemDeErro(e) });
        setProgresso(null);
        void lista.refetch();
        return;
      }
      setProgresso({ feitos: i + 1, total: pedidos.length });
    }
    setAviso(
      `${pedidos.length} pedido(s) enviado(s). O estado de cada ajuste atualiza sozinho quando a máquina responder.`,
    );
    setMarcados([]);
    setProgresso(null);
  }

  const todosMarcados = emOrdem.map((id) => ROTULO_AJUSTE[id]);
  const algumAvancado = marcados.some((id) => CLASSE_AJUSTE[id] === 'avancado');
  const fraseCerta = digitado.trim().toLowerCase().replace(/\s+/g, ' ') === FRASE_CONFIRMACAO_AJUSTE;
  const reinicia = marcados.some((id) => AJUSTES_QUE_REINICIAM.includes(id));
  const ocupado = progresso !== null;
  // What has no way back (packages and OneDrive are removed): the confirmation warns, and the undo is blocked while one is marked.
  const semVolta = emOrdem.filter((id) => AJUSTES_SEM_DESFAZER.includes(id));

  return (
    <div className="flex flex-col gap-4 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {podeAplicar
            ? 'Marque os ajustes e use os botões embaixo. Cada ajuste pode ser desfeito: o computador guarda como estava antes.'
            : online
              ? 'Você vê o estado dos ajustes. Aplicar e desfazer são do administrador e do gestor.'
              : 'A máquina não está respondendo agora. O estado mostrado é o da última leitura.'}
        </p>
        <Button
          variante="secundario"
          tamanho="pequeno"
          disabled={!pode || ocupado}
          onClick={() =>
            void api(`/api/maquinas/${m.id}/acoes`, { corpo: { acao: 'ajuste_ler' } })
              .then(() => setAviso('Leitura pedida. O estado atualiza sozinho quando a máquina responder.'))
              .catch((e) => setFalha({ alvo: 'atividades_desligar', mensagem: mensagemDeErro(e) }))
          }
        >
          Ler estado agora
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar ajuste (ex.: tema, OneDrive, Xbox)"
          aria-label="Buscar ajuste"
          autoComplete="off"
          className="min-w-0 basis-full rounded-md border border-border bg-background px-3 py-2 text-sm sm:max-w-sm sm:flex-1 sm:basis-auto"
        />
        <div role="group" aria-label="Mostrar" className="flex overflow-hidden rounded-md border border-border text-sm">
          {(
            [
              ['todos', 'Todos'],
              ['aplicados', 'Aplicados'],
              ['nao_aplicados', 'Não aplicados'],
            ] as const
          ).map(([valor, texto]) => (
            <button
              key={valor}
              type="button"
              aria-pressed={filtroDeEstado === valor}
              onClick={() => setFiltroDeEstado(valor)}
              className={`px-3 py-2 ${filtroDeEstado === valor ? 'bg-primary text-primary-foreground' : 'bg-background text-foreground'}`}
            >
              {texto}
            </button>
          ))}
        </div>
      </div>

      {aviso && <Alerta tipo="sucesso">{aviso}</Alerta>}
      {falha && (
        <Alerta tipo="erro">
          Parou em &ldquo;{ROTULO_AJUSTE[falha.alvo]}&rdquo;: {falha.mensagem}. Os ajustes anteriores que já foram enviados continuam como estão.
        </Alerta>
      )}
      {progresso && (
        <Alerta tipo="info">
          Enviando {progresso.feitos} de {progresso.total}…
        </Alerta>
      )}

      {nadaAchado && <p className="text-sm text-muted-foreground">Nenhum ajuste encontrado com essa busca e esse filtro.</p>}
      <div className="md:columns-2 md:gap-4">
        {colunas.map(({ cat, visiveis, aplicados }) =>
          visiveis.length === 0 ? null : (
            <details key={cat.titulo} open className="mb-4 break-inside-avoid rounded-md border border-border p-3">
              <summary className="flex cursor-pointer items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">{cat.titulo}</h3>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {aplicados} de {cat.ids.length} aplicados
                </span>
              </summary>
              {cat.nota && <p className="mt-2 text-xs text-muted-foreground">{cat.nota}</p>}
              <ul className="mt-2 flex flex-col gap-2.5">
                {visiveis.map((id) => {
                  const a = porId.get(id);
                  const ligado = a?.estado === 'aplicado';
                  const semVoltaAqui = AJUSTES_SEM_DESFAZER.includes(id) && !cat.semDesfazer;
                  const reiniciaAqui = AJUSTES_QUE_REINICIAM.includes(id);
                  return (
                    <li key={id} className="flex items-start gap-2">
                      <Caixinha
                        id={id}
                        marcado={marcados.includes(id)}
                        disabled={!podeAplicar || ocupado}
                        aoMudar={(sim) => alternar(id, sim)}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="break-words text-sm">{ROTULO_AJUSTE[id]}</span>
                          <SeloDoEstado estado={a?.estado ?? 'desconhecido'} />
                          {ligado && <span className="sr-only">aplicado</span>}
                          {semVoltaAqui && <span className="text-xs font-medium text-muted-foreground">Sem desfazer</span>}
                          {reiniciaAqui && <span className="text-xs font-medium text-muted-foreground">Pede reiniciar</span>}
                        </div>
                        <details className="text-xs text-muted-foreground">
                          <summary className="w-fit cursor-pointer py-0.5 text-foreground underline underline-offset-2">O que faz</summary>
                          <p className="mt-0.5">{EXPLICACAO_AJUSTE[id]}</p>
                          {a?.atualizadoEm && <p className="mt-1">Estado lido em {formatarDataHora(a.atualizadoEm)}.</p>}
                        </details>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </details>
          ),
        )}
      </div>

      <div className="fixed inset-x-0 bottom-0 z-10 flex flex-wrap items-center justify-between gap-2 border-t border-border bg-background p-3">
        <span className="text-sm text-muted-foreground">
          {marcados.length === 0 ? 'Nada marcado' : `${marcados.length} marcado(s)`}
          {semVolta.length > 0 && ' · há item sem desfazer'}
        </span>
        <div className="flex flex-wrap gap-2">
          <Button
            variante="secundario"
            disabled={!podeAplicar || marcados.length === 0 || ocupado || semVolta.length > 0}
            title={semVolta.length > 0 ? 'Há itens marcados que não têm desfazer.' : undefined}
            onClick={() => setConfirmando('ajuste_desfazer')}
          >
            Undo Selected Tweaks
          </Button>
          <Button
            disabled={!podeAplicar || marcados.length === 0 || ocupado}
            onClick={() => setConfirmando('ajuste_aplicar')}
          >
            Run Tweaks
          </Button>
        </div>
      </div>

      {confirmando && (
        <Dialogo
          aberto
          aoFechar={() => setConfirmando(null)}
          titulo={confirmando === 'ajuste_aplicar' ? 'Aplicar os ajustes marcados?' : 'Desfazer os ajustes marcados?'}
        >
          <div className="flex flex-col gap-4">
            <p>
              Máquina <strong className="break-words">{m.nome}</strong>. Serão enviados {marcados.length} pedido(s), um por ajuste,
              nesta ordem:
            </p>
            <ol className="ml-5 list-decimal text-sm">
              {todosMarcados.map((r) => (
                <li key={r} className="break-words">
                  {r}
                </li>
              ))}
            </ol>
            {semVolta.length > 0 && confirmando === 'ajuste_aplicar' && (
              <Alerta tipo="aviso">
                <strong>Não tem volta.</strong> {semVolta.length} item(ns) da lista removem programas do Windows e só voltam reinstalando. Confira
                os nomes acima antes de continuar.
              </Alerta>
            )}
            {reinicia && confirmando === 'ajuste_aplicar' && (
              <Alerta tipo="info">Um ou mais ajustes só valem depois de reiniciar o computador. Nada reinicia sozinho.</Alerta>
            )}
            {algumAvancado && confirmando === 'ajuste_aplicar' && (
              <label className="flex flex-col gap-1 text-sm">
                <span>
                  Há ajuste avançado na lista. Para confirmar, digite <strong>{FRASE_CONFIRMACAO_AJUSTE}</strong>:
                </span>
                <input
                  className="rounded-md border border-border bg-background px-3 py-2"
                  value={digitado}
                  onChange={(e) => setDigitado(e.target.value)}
                  autoComplete="off"
                />
              </label>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variante="secundario" onClick={() => setConfirmando(null)}>
                Cancelar
              </Button>
              <Button
                disabled={confirmando === 'ajuste_aplicar' && algumAvancado && !fraseCerta}
                onClick={() => void executar(confirmando)}
              >
                Confirmar
              </Button>
            </div>
          </div>
        </Dialogo>
      )}
    </div>
  );
}
