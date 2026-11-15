import {
  ROTULO_CONFIANCA,
  ROTULO_DADO_QUE_FALTA,
  ROTULO_VEREDITO,
  formatarCentavos,
  type AnaliseDeUpgrade,
  type CustoAproximado,
  type RespostaDaAnaliseDeUpgrade,
  type TipoDeMemoria,
  type VereditoDeUpgrade,
} from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck, CircleHelp, Cpu, PackageCheck, ShoppingCart, Wrench } from 'lucide-react';
import { Alerta } from '@/components/ui/alerta';
import { Selecao } from '@/components/ui/campo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { tem, useSessao } from '@/lib/sessao';
import type { MaquinaFicha } from '@/lib/tipos';
import { cn, formatarDataHora } from '@/lib/utils';

// The tab "Upgrade" of a machine (David, 2026-11-15; docs/superpowers/specs/2026-11-14-relatorio-da-maquina-design.md): the verdict (keep, simple
// upgrade, upgrade with a new board, replace, check on site), the recommendations in order with the price when there is one, what to check on
// site and what the inventory does not carry. Nothing here is a guess: what is missing is listed as missing.

const ESTILO_VEREDITO: Record<VereditoDeUpgrade, { classe: string; Icone: typeof Wrench }> = {
  vale_a_pena_manter: {
    classe: 'bg-[var(--status-resolvido-bg)] text-[var(--status-resolvido-fg)]',
    Icone: CircleCheck,
  },
  upgrade_simples: {
    classe: 'bg-[var(--status-aberto-bg)] text-[var(--status-aberto-fg)]',
    Icone: Wrench,
  },
  upgrade_com_placa: {
    classe: 'bg-[var(--status-aguardando-bg)] text-[var(--status-aguardando-fg)]',
    Icone: PackageCheck,
  },
  trocar_maquina: { classe: 'bg-destructive-surface text-destructive-text', Icone: ShoppingCart },
  conferir_no_local: {
    classe: 'bg-[var(--status-fechado-bg)] text-[var(--status-fechado-fg)]',
    Icone: CircleHelp,
  },
};

const ROTULO_FONTE_MEMORIA = {
  leitura: 'lido do Windows',
  deducao: 'deduzido do processador: conferir',
  tecnico: 'informado pelo técnico',
  desconhecido: 'o Windows não informou',
} as const;

const SIM_NAO = {
  sim: 'Sim',
  nao: 'Não',
  desconhecido: 'Não identificado',
  provavelmente: 'Provavelmente sim',
} as const;

function Custo({ c }: { c: CustoAproximado | null }) {
  if (!c) {
    return <span className="text-xs text-muted-foreground">Preço ainda não cadastrado.</span>;
  }
  return (
    <span className="text-sm">
      <strong>{formatarCentavos(c.medianoCentavos)}</strong>{' '}
      <span className="text-muted-foreground">
        (de {formatarCentavos(c.minimoCentavos)} a {formatarCentavos(c.maximoCentavos)}
        {c.lojas > 0 ? `, ${c.lojas} ${c.lojas === 1 ? 'loja' : 'lojas'}` : ''}; {c.peca}; em{' '}
        {formatarDataHora(c.atualizadoEm).slice(0, 10)})
      </span>
    </span>
  );
}

function Memoria({ maquinaId, a }: { maquinaId: string; a: AnaliseDeUpgrade }) {
  const { data: eu } = useSessao();
  const pode = eu ? tem(eu, 'editar_maquinas') : false;
  const mudar = useEnvio(
    (tipo: TipoDeMemoria | null) =>
      api(`/api/maquinas/${maquinaId}/memoria`, { metodo: 'PUT', corpo: { tipo } }),
    [['upgrade', maquinaId]],
  );
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div>
        <p className="text-xs text-muted-foreground">Tipo de memória</p>
        <p className="font-medium">
          {a.memoria.valor ?? 'Não identificado'}
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            {ROTULO_FONTE_MEMORIA[a.memoria.fonte]}
          </span>
        </p>
      </div>
      {pode && (
        <Selecao
          rotulo="Corrigir o tipo de memória"
          className="w-56"
          value={a.memoria.fonte === 'tecnico' ? (a.memoria.valor ?? '') : ''}
          disabled={mudar.isPending}
          onChange={(e) => mudar.mutate((e.target.value || null) as TipoDeMemoria | null)}
        >
          <option value="">Usar o que o sistema leu</option>
          <option value="DDR3">DDR3</option>
          <option value="DDR4">DDR4</option>
          <option value="DDR5">DDR5</option>
        </Selecao>
      )}
      {mudar.erroGeral && <p className="text-destructive">{mensagemDeErro(mudar.erroGeral)}</p>}
    </div>
  );
}

function Resultado({ maquinaId, a }: { maquinaId: string; a: AnaliseDeUpgrade }) {
  const { classe, Icone } = ESTILO_VEREDITO[a.veredito];
  const p = a.processador;
  return (
    <div className="flex flex-col gap-4">
      <section
        aria-labelledby="veredito-titulo"
        className={cn('flex flex-col gap-1 rounded-card p-4', classe)}
      >
        <h2
          id="veredito-titulo"
          className="flex flex-wrap items-center gap-2 text-lg font-semibold"
        >
          <Icone className="size-5" aria-hidden />
          {ROTULO_VEREDITO[a.veredito]}
          <span className="text-xs font-normal">{ROTULO_CONFIANCA[a.confianca]}</span>
        </h2>
        <p className="text-sm">{a.resumo}</p>
      </section>

      <section aria-labelledby="partes-titulo" className="rounded-card border border-border p-4">
        <h2 id="partes-titulo" className="mb-2 flex items-center gap-2 font-semibold">
          <Cpu className="size-4" aria-hidden />
          Processador e memória
        </h2>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-xs text-muted-foreground">Equipamento</dt>
            <dd>
              {a.tipoDeEquipamento === 'notebook'
                ? 'Notebook'
                : a.tipoDeEquipamento === 'desktop'
                  ? 'Desktop'
                  : 'Não identificado'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Geração</dt>
            <dd>{p.geracao ? `${p.geracao}ª` : 'Não identificada'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Socket</dt>
            <dd>
              {p.socket ??
                (p.soldado === 'sim' || p.soldado === 'provavelmente'
                  ? 'Soldado na placa'
                  : 'Não identificado')}
              {p.socketLido && (
                <span className="ml-1 text-xs text-muted-foreground">(lido da BIOS)</span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Vídeo integrado</dt>
            <dd>{SIM_NAO[p.igpu]}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Processador soldado</dt>
            <dd>{SIM_NAO[p.soldado]}</dd>
          </div>
        </dl>
        {a.arranjo && (
          <dl className="mt-3 grid gap-x-6 gap-y-2 border-t border-border pt-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-xs text-muted-foreground">Slots de memória</dt>
              <dd>
                {a.arranjo.slots} ({a.arranjo.livres} {a.arranjo.livres === 1 ? 'livre' : 'livres'})
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Memória soldada</dt>
              <dd>
                {a.arranjo.soldada === null
                  ? 'Não identificado'
                  : a.arranjo.soldada
                    ? 'Sim'
                    : 'Não'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Máximo que a placa aceita</dt>
              <dd>
                {a.arranjo.maximoBytes
                  ? `${Math.floor(a.arranjo.maximoBytes / 1024 ** 3)} GB`
                  : 'Não informado'}
              </dd>
            </div>
          </dl>
        )}
        <div className="mt-3 border-t border-border pt-3">
          <Memoria maquinaId={maquinaId} a={a} />
        </div>
      </section>

      <section aria-labelledby="recomendacoes-titulo" className="flex flex-col gap-3">
        <h2 id="recomendacoes-titulo" className="font-semibold">
          O que fazer, em ordem
        </h2>
        {a.recomendacoes.length === 0 ? (
          <Vazio titulo="Nenhuma recomendação" />
        ) : (
          <ol className="flex flex-col gap-3">
            {a.recomendacoes.map((r) => (
              <li key={r.codigo} className="rounded-card border border-border p-3">
                <p className="font-medium">{r.titulo}</p>
                <p className="text-sm">{r.porque}</p>
                <p className="mt-1">
                  <Custo c={r.custo} />
                </p>
                {r.conferir.length > 0 && (
                  <div className="mt-2 text-sm">
                    <p className="text-xs font-semibold text-muted-foreground">Conferir no local</p>
                    <ul className="list-disc pl-5">
                      {r.conferir.map((c) => (
                        <li key={c} className="break-words">
                          {c}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>

      {a.dadosQueFaltam.length > 0 && (
        <Alerta tipo="info">
          <p className="font-medium">Dados que o sistema ainda não tem</p>
          <ul className="mt-1 list-disc pl-5 text-sm">
            {a.dadosQueFaltam.map((d) => (
              <li key={d}>{ROTULO_DADO_QUE_FALTA[d] ?? d}</li>
            ))}
          </ul>
          <p className="mt-1 text-xs">
            Por isso a confiança não é alta: confira esses pontos no local antes de comprar.
          </p>
        </Alerta>
      )}
    </div>
  );
}

export function AbaUpgrade({ m }: { m: MaquinaFicha }) {
  const q = useQuery({
    queryKey: ['upgrade', m.id],
    queryFn: () => api<RespostaDaAnaliseDeUpgrade>(`/api/maquinas/${m.id}/upgrade`),
  });
  if (q.isPending) return <Carregando />;
  if (q.isError) {
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  }
  if (!q.data.analise) {
    return (
      <Vazio titulo="Esta máquina ainda não enviou o inventário">
        A análise de upgrade usa o que o agente coleta. Instale o agente e espere o primeiro
        inventário.
      </Vazio>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        Baseado no inventário de {q.data.coletadoEm ? formatarDataHora(q.data.coletadoEm) : '—'}. É
        uma estimativa para orientar a conversa com o cliente: confira no local antes de comprar.
      </p>
      <Resultado maquinaId={m.id} a={q.data.analise} />
    </div>
  );
}
