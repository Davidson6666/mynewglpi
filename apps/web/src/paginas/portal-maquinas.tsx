import type { MaquinaPortalResumo } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { formatarDataPortal } from '@/lib/utils';
import { Cabecalho } from './placeholders';

/** Machines of the customer's released units: name, sector, unit, status and last ticket only. */
export function PortalMaquinas() {
  const q = useQuery({
    queryKey: ['portal', 'maquinas'],
    queryFn: () => api<MaquinaPortalResumo[]>('/api/portal/maquinas'),
  });

  return (
    <>
      <Cabecalho titulo="Minhas máquinas" />
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data?.length === 0 && <Vazio titulo="Nenhuma máquina cadastrada nas suas unidades." />}
      {q.data && q.data.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-2">
          {q.data.map((m) => (
            <CartaoMaquina key={m.id} maquina={m} />
          ))}
        </ul>
      )}
    </>
  );
}

/** Whole card is the link to the machine page; at least 44px high. */
export function CartaoMaquina({ maquina: m }: { maquina: MaquinaPortalResumo }) {
  return (
    <li>
      <Link
        to={`/minhas-maquinas/${m.id}`}
        className="flex h-full min-h-11 min-w-0 flex-col gap-2 rounded-card border border-border px-4 py-3 no-underline hover:bg-surface"
      >
        <span className="font-medium break-words">{m.nome}</span>
        <span className="text-sm break-words">{m.setor ? `Setor: ${m.setor}` : 'Sem setor'}</span>
        <span className="text-sm break-words text-muted-foreground">Unidade: {m.unidade}</span>
        <span className="flex flex-wrap items-center gap-2 text-sm">
          <span className="inline-flex rounded-control border border-border bg-surface px-2 py-0.5 text-xs font-medium">
            {m.status}
          </span>
        </span>
        <span className="text-sm text-muted-foreground">
          {m.ultimoChamadoEm
            ? `Último chamado: ${formatarDataPortal(m.ultimoChamadoEm)}`
            : 'Nenhum chamado ainda'}
        </span>
      </Link>
    </li>
  );
}
