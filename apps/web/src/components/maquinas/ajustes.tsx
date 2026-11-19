import {
  AJUSTES_QUE_REINICIAM,
  CLASSE_AJUSTE,
  EXPLICACAO_AJUSTE,
  FRASE_CONFIRMACAO_AJUSTE,
  ROTULO_AJUSTE,
  ROTULO_ESTADO_AJUSTE,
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
import { useEnvio } from '@/lib/envio';
import { tem, useSessao } from '@/lib/sessao';
import type { MaquinaFicha } from '@/lib/tipos';
import { formatarDataHora } from '@/lib/utils';
import { usePodeMexer } from './acoes-do-inventario';

// The Windows tweaks of a machine (David, 2026-11-19; docs/superpowers/specs/2026-11-19-ajustes-do-windows-design.md). The server only
// receives the id of a tweak of the fixed list; the machine keeps how it was before, so "Desfazer" goes back exactly. Applying and undoing
// need the permission aplicar_ajustes (admin and manager); without it the tab only shows the state.

type Pedido = 'ajuste_aplicar' | 'ajuste_desfazer';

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

export function AbaAjustes({ m }: { m: MaquinaFicha }) {
  const { data: eu } = useSessao();
  const { pode, online } = usePodeMexer(m);
  const podeAplicar = pode && (eu ? tem(eu, 'aplicar_ajustes') : false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [escolha, setEscolha] = useState<{ id: IdDeAjuste; acao: Pedido } | null>(null);
  const [digitado, setDigitado] = useState('');

  const lista = useQuery({
    queryKey: ['ajustes', m.id],
    queryFn: () => api<AjusteDaMaquina[]>(`/api/maquinas/${m.id}/ajustes`),
    refetchInterval: 20_000,
  });

  const chaves = [
    ['ajustes', m.id],
    ['acoes', m.id],
    ['historico', m.id],
  ];
  const pedido = useEnvio(
    ({ acao, alvo }: { acao: Pedido; alvo: IdDeAjuste }) =>
      api<{ id: string }>(`/api/maquinas/${m.id}/acoes`, { corpo: { acao, alvo } }).then((r) => {
        setAviso(
          `Pedido enviado: ${acao === 'ajuste_aplicar' ? 'aplicar' : 'desfazer'} "${ROTULO_AJUSTE[alvo]}". O estado atualiza sozinho quando a máquina responder.`,
        );
        return r;
      }),
    chaves,
    () => setEscolha(null),
  );
  const leitura = useEnvio(
    () =>
      api<{ id: string }>(`/api/maquinas/${m.id}/acoes`, { corpo: { acao: 'ajuste_ler' } }).then((r) => {
        setAviso('Leitura pedida. O estado atualiza sozinho quando a máquina responder.');
        return r;
      }),
    chaves,
  );

  if (m.agenteLegado) {
    return <Alerta tipo="info">Esta máquina usa o agente legado, que só faz inventário. Ajustes não existem nela.</Alerta>;
  }
  if (lista.isPending) return <Carregando />;
  if (lista.isError)
    return <ErroAoCarregar mensagem={mensagemDeErro(lista.error)} tentarDeNovo={() => void lista.refetch()} />;

  const avancado = escolha ? CLASSE_AJUSTE[escolha.id] === 'avancado' : false;
  const fraseCerta = digitado.trim().toLowerCase().replace(/\s+/g, ' ') === FRASE_CONFIRMACAO_AJUSTE;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {podeAplicar
            ? 'Cada ajuste pode ser desfeito: o computador guarda como estava antes.'
            : online
              ? 'Você vê o estado dos ajustes. Aplicar e desfazer são do administrador e do gestor.'
              : 'A máquina não está respondendo agora. O estado mostrado é o da última leitura.'}
        </p>
        <Button
          variante="secundario"
          tamanho="pequeno"
          disabled={!pode}
          carregando={leitura.isPending}
          onClick={() => leitura.mutate(undefined)}
        >
          Ler estado agora
        </Button>
      </div>
      {aviso && <Alerta tipo="sucesso">{aviso}</Alerta>}
      {leitura.erroGeral && <Alerta tipo="erro">{mensagemDeErro(leitura.erroGeral)}</Alerta>}

      <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
        {lista.data.map((a) => (
          <li key={a.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="break-words">{ROTULO_AJUSTE[a.id]}</strong>
                <SeloDoEstado estado={a.estado} />
              </div>
              <p className="mt-1 text-sm text-muted-foreground">{EXPLICACAO_AJUSTE[a.id]}</p>
              {AJUSTES_QUE_REINICIAM.includes(a.id) && (
                <p className="mt-1 text-xs text-muted-foreground">Vale depois de reiniciar o computador.</p>
              )}
              {a.atualizadoEm && (
                <p className="mt-1 text-xs text-muted-foreground">Última mudança: {formatarDataHora(a.atualizadoEm)}</p>
              )}
            </div>
            {podeAplicar && (
              <div className="flex shrink-0 flex-wrap gap-2">
                <Button
                  tamanho="pequeno"
                  disabled={a.estado === 'aplicado'}
                  aria-label={`Aplicar ${ROTULO_AJUSTE[a.id]}`}
                  onClick={() => {
                    pedido.reset();
                    setDigitado('');
                    setEscolha({ id: a.id, acao: 'ajuste_aplicar' });
                  }}
                >
                  Aplicar
                </Button>
                <Button
                  variante="secundario"
                  tamanho="pequeno"
                  disabled={a.estado === 'nao_aplicado'}
                  aria-label={`Desfazer ${ROTULO_AJUSTE[a.id]}`}
                  onClick={() => {
                    pedido.reset();
                    setDigitado('');
                    setEscolha({ id: a.id, acao: 'ajuste_desfazer' });
                  }}
                >
                  Desfazer
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {escolha && (
        <Dialogo
          aberto
          aoFechar={() => setEscolha(null)}
          titulo={`${escolha.acao === 'ajuste_aplicar' ? 'Aplicar' : 'Desfazer'}: ${ROTULO_AJUSTE[escolha.id]}?`}
        >
          <div className="flex flex-col gap-4">
            <p>
              Máquina <strong className="break-words">{m.nome}</strong>.
            </p>
            <p>{EXPLICACAO_AJUSTE[escolha.id]}</p>
            {avancado && escolha.acao === 'ajuste_aplicar' && (
              <label className="flex flex-col gap-1 text-sm">
                Este é um ajuste avançado. Para confirmar, digite <strong>{FRASE_CONFIRMACAO_AJUSTE}</strong>:
                <input
                  className="rounded-md border border-border bg-background px-3 py-2"
                  value={digitado}
                  onChange={(e) => setDigitado(e.target.value)}
                  autoComplete="off"
                />
              </label>
            )}
            {pedido.erroGeral && <Alerta tipo="erro">{mensagemDeErro(pedido.erroGeral)}</Alerta>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variante="secundario" onClick={() => setEscolha(null)}>
                Cancelar
              </Button>
              <Button
                carregando={pedido.isPending}
                disabled={avancado && escolha.acao === 'ajuste_aplicar' && !fraseCerta}
                onClick={() => pedido.mutate({ acao: escolha.acao, alvo: escolha.id })}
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
