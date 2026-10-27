import type { MaquinaPortalResumo } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { tem, useSessao } from '@/lib/sessao';
import { formatarDataPortal } from '@/lib/utils';
import { Cabecalho } from './placeholders';

/** Link to the form of a new ticket with this machine already chosen. */
export const aoAbrirChamadoDaMaquina = (id: string) => `/meus-chamados/novo?maquina=${id}`;

const classeAbrir =
  'inline-flex min-h-11 items-center justify-center rounded-control border border-border px-3 text-sm font-medium no-underline hover:bg-surface sm:min-h-9';

/**
 * Machines of the customer's released units, grouped by unit and, inside it, by sector: name, status, last ticket and a button to
 * open a ticket for that machine. Only what the customer may see (the API sends nothing else).
 */
export function PortalMaquinas() {
  const usuario = useSessao().data;
  const podeAbrir = usuario ? tem(usuario, 'abrir_chamados') : false;
  const q = useQuery({
    queryKey: ['portal', 'maquinas'],
    queryFn: () => api<MaquinaPortalResumo[]>('/api/portal/maquinas'),
  });
  // The computers the team linked to this person come first and apart; the rest keep the grouping by unit and sector.
  const minhas = useMemo(() => (q.data ?? []).filter((m) => m.minha), [q.data]);
  const unidades = useMemo(() => {
    const porUnidade = new Map<string, Map<string, MaquinaPortalResumo[]>>();
    for (const m of (q.data ?? []).filter((x) => !x.minha)) {
      const setores = porUnidade.get(m.unidade) ?? new Map<string, MaquinaPortalResumo[]>();
      const chave = m.setor ?? '';
      setores.set(chave, [...(setores.get(chave) ?? []), m]);
      porUnidade.set(m.unidade, setores);
    }
    return [...porUnidade.entries()].map(([nome, setores]) => ({
      nome,
      setores: [...setores.entries()]
        .sort(([a], [b]) => a.localeCompare(b, 'pt-BR'))
        .map(([setor, maquinas]) => ({ setor, maquinas })),
      total: [...setores.values()].reduce((n, l) => n + l.length, 0),
    }));
  }, [q.data]);

  return (
    <>
      <Cabecalho titulo="Minhas máquinas" />
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data?.length === 0 && <Vazio titulo="Nenhuma máquina cadastrada nas suas unidades." />}
      {minhas.length > 0 && (
        <section aria-labelledby="seus-computadores" className="mb-4">
          <h2 id="seus-computadores" className="mb-2 font-semibold">
            {minhas.length === 1 ? 'Seu computador' : 'Seus computadores'}
          </h2>
          <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
            {minhas.map((m) => (
              <LinhaDaMaquina key={m.id} maquina={m} podeAbrir={podeAbrir} destaque />
            ))}
          </ul>
        </section>
      )}
      {minhas.length > 0 && unidades.length > 0 && (
        <h2 className="mb-2 font-semibold">Outros computadores da empresa</h2>
      )}
      <div className="flex flex-col gap-3">
        {unidades.map((u) => (
          <details key={u.nome} open className="rounded-card border border-border">
            <summary className="flex cursor-pointer flex-wrap items-baseline justify-between gap-x-4 px-4 py-3">
              <span className="font-medium break-words">{u.nome}</span>
              <span className="text-sm text-muted-foreground">
                {u.total} {u.total === 1 ? 'máquina' : 'máquinas'}
              </span>
            </summary>
            {u.setores.map((s) => (
              <div key={s.setor || 'sem-setor'} className="border-t border-border">
                <h3 className="bg-surface px-4 py-1 text-xs font-semibold text-muted-foreground">
                  {s.setor ? `Setor: ${s.setor}` : 'Sem setor'}
                </h3>
                <ul className="flex flex-col divide-y divide-border">
                  {s.maquinas.map((m) => (
                    <LinhaDaMaquina key={m.id} maquina={m} podeAbrir={podeAbrir} />
                  ))}
                </ul>
              </div>
            ))}
          </details>
        ))}
      </div>
    </>
  );
}

/** One machine: the name opens its page; the button opens a ticket for it. */
function LinhaDaMaquina({
  maquina: m,
  podeAbrir,
  destaque = false,
}: {
  maquina: MaquinaPortalResumo;
  podeAbrir: boolean;
  /** The person's own computer: bold name and a label. */
  destaque?: boolean;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
      <Link
        to={`/minhas-maquinas/${m.id}`}
        className="flex min-h-11 min-w-0 flex-1 basis-60 flex-col justify-center gap-0.5 no-underline hover:underline"
      >
        <span
          className={`flex items-center gap-1 break-words ${destaque ? 'font-bold' : 'font-medium'}`}
        >
          {m.nome}
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
          {destaque && (
            <span className="inline-flex rounded-control bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground">
              Seu computador
            </span>
          )}
          <span className="inline-flex rounded-control border border-border bg-surface px-2 py-0.5 text-xs font-medium text-foreground">
            {m.status}
          </span>
          <span>
            {m.ultimoChamadoEm
              ? `Último chamado: ${formatarDataPortal(m.ultimoChamadoEm)}`
              : 'Nenhum chamado ainda'}
          </span>
        </span>
      </Link>
      {podeAbrir && (
        <Link
          to={aoAbrirChamadoDaMaquina(m.id)}
          className={classeAbrir}
          aria-label={`Abrir chamado para ${m.nome}`}
        >
          Abrir chamado
        </Link>
      )}
    </li>
  );
}
