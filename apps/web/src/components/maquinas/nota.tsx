import { ROTULO_FAIXA_NOTA, type FaixaNota, type NotaDaMaquina } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { BotaoFazerOrcamento } from '@/components/orcamentos/fazer-orcamento';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { tem, useSessao } from '@/lib/sessao';
import type { MaquinaResumo } from '@/lib/tipos';
import { cn, formatarDataHora } from '@/lib/utils';

// The machine score (2026-11-05; docs/superpowers/specs/2026-11-05-nota-e-orcamento-design.md): team only, a triage tool.

const ESTILO_FAIXA: Record<FaixaNota, string> = {
  bom: 'bg-[var(--status-resolvido-bg)] text-[var(--status-resolvido-fg)]',
  atencao: 'bg-[var(--status-aguardando-bg)] text-[var(--status-aguardando-fg)]',
  cuidado: 'bg-[var(--status-atrasado-bg)] text-[var(--status-atrasado-fg)]',
};

const SEM_INFORMACAO: Record<string, string> = {
  memoria: 'memória',
  disco: 'HD/SSD do Windows',
  antivirus: 'antivírus',
  windows: 'versão do Windows',
  idade: 'idade da máquina (data da BIOS)',
};

/** The score as a small colored badge; the label tells everything for screen readers. */
export function BadgeNota({ nome, nota, faixa }: { nome: string; nota: number; faixa: FaixaNota }) {
  return (
    <span
      aria-label={`Nota de ${nome}: ${nota}, ${ROTULO_FAIXA_NOTA[faixa]}`}
      title={ROTULO_FAIXA_NOTA[faixa]}
      className={cn(
        'inline-flex min-w-9 shrink-0 items-center justify-center rounded-control px-1.5 py-0.5 text-xs font-semibold tabular-nums',
        ESTILO_FAIXA[faixa],
      )}
    >
      {nota}
    </span>
  );
}

/** "Máquinas que mais precisam de atenção": the machines under 80, worst first (at most 10). */
export function MaquinasQueMaisPrecisam({ maquinas }: { maquinas: MaquinaResumo[] }) {
  const piores = maquinas
    .filter((m) => m.ativo && m.nota != null && m.faixa && m.nota < 80)
    .sort((a, b) => (a.nota ?? 0) - (b.nota ?? 0))
    .slice(0, 10);
  if (piores.length === 0) return null;
  return (
    <section
      aria-labelledby="maquinas-atencao"
      className="mb-3 rounded-card border border-border p-3"
    >
      <h3 id="maquinas-atencao" className="mb-2 text-sm font-semibold">
        Máquinas que mais precisam de atenção
      </h3>
      <ul className="flex flex-col divide-y divide-border">
        {piores.map((m) => (
          <li key={m.id}>
            <Link
              to={`/maquinas/${m.id}`}
              className="flex items-center justify-between gap-3 py-1.5 no-underline hover:underline"
            >
              <span className="min-w-0 truncate">{m.nome}</span>
              <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                {ROTULO_FAIXA_NOTA[m.faixa as FaixaNota]}
                <BadgeNota nome={m.nome} nota={m.nota as number} faixa={m.faixa as FaixaNota} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The block on the machine record: the score, each reason with its suggestion, and what could not be judged. */
export function NotaDaMaquinaBloco({
  maquinaId,
  clienteId,
}: {
  maquinaId: string;
  clienteId: string;
}) {
  const { data: eu } = useSessao();
  const q = useQuery({
    queryKey: ['nota', maquinaId],
    queryFn: () =>
      api<{ nota: NotaDaMaquina | null; coletadoEm: string | null }>(
        `/api/maquinas/${maquinaId}/nota`,
      ),
  });
  return (
    <section aria-labelledby="nota-da-maquina" className="rounded-card border border-border p-4">
      <h2 id="nota-da-maquina" className="mb-2 text-base font-semibold">
        Nota da máquina
      </h2>
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data && !q.data.nota && (
        <p className="text-muted-foreground">
          Sem nota: a máquina ainda não tem inventário enviado pelo agente.
        </p>
      )}
      {q.data?.nota && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span
              className={cn(
                'inline-flex size-14 items-center justify-center rounded-card text-2xl font-bold tabular-nums',
                ESTILO_FAIXA[q.data.nota.faixa],
              )}
            >
              {q.data.nota.nota}
            </span>
            <span>
              <span className="block font-semibold">{ROTULO_FAIXA_NOTA[q.data.nota.faixa]}</span>
              {q.data.coletadoEm && (
                <span className="block text-xs text-muted-foreground">
                  Inventário de {formatarDataHora(q.data.coletadoEm)}
                </span>
              )}
            </span>
          </div>
          {q.data.nota.motivos.length === 0 ? (
            <p className="text-muted-foreground">Nada a melhorar pelo que o agente coletou.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {q.data.nota.motivos.map((m) => (
                <li
                  key={m.codigo}
                  className="flex flex-wrap items-start justify-between gap-2 py-2"
                >
                  <span className="min-w-0">
                    <span className="block break-words">{m.texto}</span>
                    <span className="block text-sm font-medium break-words">{m.sugestao}</span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {m.pontos > 0 ? `−${m.pontos}` : 'sugestão'}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {q.data.nota.semInformacao.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Sem informação para avaliar:{' '}
              {q.data.nota.semInformacao.map((s) => SEM_INFORMACAO[s] ?? s).join(', ')}.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {eu && tem(eu, 'fazer_orcamentos') && q.data.nota.motivos.length > 0 && (
              <BotaoFazerOrcamento clienteId={clienteId} maquinaIds={[maquinaId]} />
            )}
            <a
              className="inline-flex min-h-11 items-center rounded-control border border-border px-3 text-sm font-medium no-underline sm:min-h-9"
              href={`/api/maquinas/${maquinaId}/laudo`}
              rel="noreferrer"
              download
            >
              Baixar laudo
            </a>
          </div>
        </div>
      )}
    </section>
  );
}
