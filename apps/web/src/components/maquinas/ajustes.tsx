import {
  AJUSTES_QUE_REINICIAM,
  CLASSE_AJUSTE,
  EXPLICACAO_AJUSTE,
  FRASE_CONFIRMACAO_AJUSTE,
  ROTULO_AJUSTE,
  ROTULO_ESTADO_AJUSTE,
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
import { esperarResposta, sequenciaDoLote, type AcaoDeAjuste } from './ajustes-em-lote';

// The Windows tweaks of a machine (David, 2026-11-19 and 2026-11-21; docs/superpowers/specs/2026-11-21-tela-de-ajustes-como-o-christitus.md).
// Layout of the reference tool: categories in columns, a checkbox per tweak, the switches for the preferences, and "Run Tweaks" / "Undo
// Selected Tweaks" at the bottom. Nothing is sent before the confirmation lists every marked tweak; the batch goes one request per tweak,
// in order, and stops at the first failure.

const CATEGORIAS: { titulo: string; ids: IdDeAjuste[]; interruptores?: boolean }[] = [
  {
    titulo: 'Essential Tweaks',
    ids: [
      'atividades_desligar',
      'sugestoes_loja_reduzir',
      'localizacao_desligar',
      'hibernacao_desligar',
      'entrega_p2p_desligar',
      'metadados_dispositivo_rede_bloquear',
      'wpbt_desligar',
      'indexacao_desligar',
    ],
  },
  { titulo: 'Advanced Tweaks — CAUTION', ids: [] },
  { titulo: 'Customize Preferences', ids: [], interruptores: true },
];

const COR_DO_ESTADO: Record<EstadoAjuste, string> = {
  aplicado: 'border-emerald-600/40 bg-emerald-600/10 text-emerald-800 dark:text-emerald-300',
  nao_aplicado: 'border-border bg-muted text-muted-foreground',
  parcial: 'border-amber-600/40 bg-amber-600/10 text-amber-800 dark:text-amber-300',
  desconhecido: 'border-border bg-muted text-muted-foreground',
};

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

/** A switch for the preferences: on or off, as the reference tool shows them. */
function Interruptor({
  id,
  ligado,
  disabled,
  aoMudar,
}: {
  id: IdDeAjuste;
  ligado: boolean;
  disabled: boolean;
  aoMudar: (ligado: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={ligado}
      aria-label={ROTULO_AJUSTE[id]}
      disabled={disabled}
      onClick={() => aoMudar(!ligado)}
      className={`relative mt-1 h-5 w-9 shrink-0 rounded-full transition-colors ${ligado ? 'bg-primary' : 'bg-muted'} disabled:opacity-50`}
    >
      <span
        className={`absolute top-0.5 size-4 rounded-full bg-background transition-transform ${ligado ? 'translate-x-4' : 'translate-x-0.5'}`}
      />
    </button>
  );
}

export function AbaAjustes({ m }: { m: MaquinaFicha }) {
  const { data: eu } = useSessao();
  const { pode, online } = usePodeMexer(m);
  const podeAplicar = pode && (eu ? tem(eu, 'aplicar_ajustes') : false);
  const [marcados, setMarcados] = useState<IdDeAjuste[]>([]);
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
        // One pending action per machine: wait for the answer before the next request (up to ~5 minutes per tweak).
        const estado = await esperarResposta(
          async () => {
            const hist = await api<AcaoRemotaDaMaquina[]>(`/api/maquinas/${m.id}/acoes`);
            return hist.find((a) => a.id === id)?.estado ?? 'aguardando';
          },
          { espera: () => new Promise((r) => setTimeout(r, 2000)), tentativas: 150 },
        );
        if (estado !== 'concluida') {
          throw new Error(
            estado === null
              ? 'A máquina não respondeu a tempo.'
              : estado === 'recusada'
                ? 'A máquina recusou o pedido.'
                : 'O pedido não deu certo na máquina.',
          );
        }
      } catch (e) {
        setFalha({ alvo: p.alvo as IdDeAjuste, mensagem: mensagemDeErro(e) });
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

      <div className="grid gap-4 md:grid-cols-2">
        {CATEGORIAS.map((cat) => (
          <section key={cat.titulo} className="rounded-md border border-border p-3">
            <h3 className="mb-2 text-sm font-semibold">{cat.titulo}</h3>
            {cat.ids.length === 0 && cat.titulo.startsWith('Advanced') && (
              <p className="text-xs text-muted-foreground">Ajustes avançados ainda não estão disponíveis nesta versão.</p>
            )}
            {cat.ids.length === 0 && cat.interruptores && (
              <p className="text-xs text-muted-foreground">Preferências visuais e de comportamento ainda não estão disponíveis nesta versão.</p>
            )}
            <ul className="flex flex-col gap-2">
              {cat.ids.map((id) => {
                const a = porId.get(id);
                const ligado = a?.estado === 'aplicado';
                return (
                  <li key={id} className="flex items-start gap-2">
                    <Caixinha
                      id={id}
                      marcado={marcados.includes(id)}
                      disabled={!podeAplicar || ocupado}
                      aoMudar={(sim) => alternar(id, sim)}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="break-words text-sm">{ROTULO_AJUSTE[id]}</span>
                        <SeloDoEstado estado={a?.estado ?? 'desconhecido'} />
                        {ligado && <span className="sr-only">aplicado</span>}
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">{EXPLICACAO_AJUSTE[id]}</p>
                      {AJUSTES_QUE_REINICIAM.includes(id) && (
                        <p className="mt-0.5 text-xs text-muted-foreground">Vale depois de reiniciar o computador.</p>
                      )}
                      {a?.atualizadoEm && (
                        <p className="mt-0.5 text-xs text-muted-foreground">Última mudança: {formatarDataHora(a.atualizadoEm)}</p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            {cat.interruptores && (
              <ul className="mt-2 flex flex-col gap-2">
                {/* The preferences of the reference tool come in the phases after this one: shown here, disabled, until they exist. */}
                <li className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Interruptor id="atividades_desligar" ligado={false} disabled aoMudar={() => {}} />
                  <span>Em breve</span>
                </li>
              </ul>
            )}
          </section>
        ))}
      </div>

      <div className="fixed inset-x-0 bottom-0 z-10 flex flex-wrap items-center justify-between gap-2 border-t border-border bg-background p-3">
        <span className="text-sm text-muted-foreground">
          {marcados.length === 0 ? 'Nada marcado' : `${marcados.length} marcado(s)`}
        </span>
        <div className="flex flex-wrap gap-2">
          <Button
            variante="secundario"
            disabled={!podeAplicar || marcados.length === 0 || ocupado}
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
            {reinicia && confirmando === 'ajuste_aplicar' && (
              <Alerta tipo="info">Um ou mais ajustes só valem depois de reiniciar o computador. Nada reinicia sozinho.</Alerta>
            )}
            {algumAvancado && confirmando === 'ajuste_aplicar' && (
              <label className="flex flex-col gap-1 text-sm">
                Há ajuste avançado na lista. Para confirmar, digite <strong>{FRASE_CONFIRMACAO_AJUSTE}</strong>:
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
