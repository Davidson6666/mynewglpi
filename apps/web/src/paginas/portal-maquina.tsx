import type { MaquinaPortalDetalhe } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { tem, useSessao } from '@/lib/sessao';
import { aoAbrirChamadoDaMaquina } from './portal-maquinas';
import { CartaoChamado } from '@/components/portal/chamado-portal';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, ErroDaApi, mensagemDeErro } from '@/lib/api';
import { formatarDataPortal } from '@/lib/utils';
import { Cabecalho } from './placeholders';

const classeVoltar =
  'inline-flex min-h-11 items-center gap-2 rounded-control px-2 font-medium no-underline hover:bg-surface sm:min-h-9';

/**
 * One machine of the customer. The API sends only name, sector, unit, status and the tickets
 * the customer may see; any unknown or unreleased machine answers 404 and shows the same screen.
 */
export function PortalMaquina() {
  const { id = '' } = useParams();
  const q = useQuery({
    queryKey: ['portal', 'maquina', id],
    queryFn: () => api<MaquinaPortalDetalhe>(`/api/portal/maquinas/${id}`),
  });

  return (
    <>
      <Link to="/minhas-maquinas" className={`${classeVoltar} mb-4 -ml-2`}>
        <ArrowLeft className="size-4" aria-hidden />
        Minhas máquinas
      </Link>
      {q.isPending && <Carregando />}
      {q.isError && q.error instanceof ErroDaApi && q.error.status === 404 && <NaoEncontrada />}
      {q.isError && !(q.error instanceof ErroDaApi && q.error.status === 404) && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data && <Ficha maquina={q.data} />}
    </>
  );
}

function NaoEncontrada() {
  return (
    <>
      <Cabecalho titulo="Máquina não encontrada" />
      <Vazio titulo="Esta máquina não está disponível para a sua conta.">
        Ela pode ter sido removida ou você não tem acesso a ela. Volte e escolha outra máquina.
      </Vazio>
    </>
  );
}

function Ficha({ maquina: m }: { maquina: MaquinaPortalDetalhe }) {
  const usuario = useSessao().data;
  const podeAbrir = usuario ? tem(usuario, 'abrir_chamados') : false;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold break-words">
          {m.nome}
          {m.minha && (
            <span className="inline-flex rounded-control bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground">
              Seu computador
            </span>
          )}
        </h1>
        {podeAbrir && (
          <Link
            to={aoAbrirChamadoDaMaquina(m.id)}
            className="inline-flex min-h-11 items-center justify-center rounded-control bg-accent px-4 font-medium text-accent-foreground no-underline hover:bg-accent-hover sm:min-h-9"
          >
            Abrir chamado nesta máquina
          </Link>
        )}
      </div>
      <dl className="mb-8 grid gap-3 rounded-card border border-border p-4 sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-sm text-muted-foreground">Setor</dt>
          <dd className="font-medium break-words">{m.setor ?? 'Sem setor'}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-sm text-muted-foreground">Unidade</dt>
          <dd className="font-medium break-words">{m.unidade}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-sm text-muted-foreground">Status</dt>
          <dd className="font-medium">{m.status}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-sm text-muted-foreground">Último chamado</dt>
          <dd className="font-medium">
            {m.ultimoChamadoEm ? formatarDataPortal(m.ultimoChamadoEm) : 'Nenhum chamado ainda'}
          </dd>
        </div>
      </dl>
      <section aria-labelledby="maquina-chamados">
        <h2 id="maquina-chamados" className="mb-3 text-lg font-semibold">
          Chamados desta máquina
        </h2>
        {m.chamados.length === 0 ? (
          <Vazio titulo="Nenhum chamado para esta máquina." />
        ) : (
          <ul className="flex flex-col gap-3">
            {m.chamados.map((c) => (
              <CartaoChamado key={c.id} chamado={c} />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
