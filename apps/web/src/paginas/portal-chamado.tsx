import { formatarDataHoraCliente, type ChamadoPortalDetalhe } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { StatusPortal } from '@/components/portal/chamado-portal';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { cn } from '@/lib/utils';

const classeVoltar =
  'inline-flex min-h-11 items-center gap-2 rounded-control px-2 font-medium no-underline hover:bg-surface sm:min-h-9';

function Voltar() {
  return (
    <Link to="/meus-chamados/todos" className={cn(classeVoltar, 'mb-4 -ml-2')}>
      <ArrowLeft className="size-4" aria-hidden />
      Voltar
    </Link>
  );
}

function Dado({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{rotulo}</dt>
      <dd className="font-medium break-words">{children}</dd>
    </div>
  );
}

/** Ticket detail. Read-only: confirming, reopening, commenting and attachments come later. */
export function PortalChamado() {
  const { id = '' } = useParams();
  const q = useQuery({
    queryKey: ['portal', 'chamado', id],
    queryFn: () => api<ChamadoPortalDetalhe>(`/api/portal/chamados/${id}`),
    enabled: id !== '',
  });

  if (q.isPending) {
    return (
      <>
        <Voltar />
        <Carregando />
      </>
    );
  }
  if (q.isError) {
    return (
      <>
        <Voltar />
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      </>
    );
  }

  const c = q.data;
  const prazo = c.prazoConfirmacaoEm
    ? formatarDataHoraCliente(new Date(c.prazoConfirmacaoEm))
    : null;

  return (
    <article className="min-w-0">
      <Voltar />
      <h1 className="mb-4 text-xl font-semibold break-words">
        <span className="block font-mono text-sm font-normal text-muted-foreground break-all">
          {c.numero}
        </span>
        {c.titulo}
      </h1>

      <div
        className={cn(
          'mb-6 rounded-card border p-4',
          c.precisaDeAcao ? 'border-foreground bg-surface' : 'border-border',
        )}
      >
        <p className="mb-1 text-sm text-muted-foreground">Situação</p>
        <StatusPortal texto={c.statusTexto} precisaDeAcao={c.precisaDeAcao} destaque />
        {c.precisaDeAcao && <p className="mt-2 text-sm font-medium">Precisamos da sua ação.</p>}
        {prazo && <p className="mt-2 text-sm">Confirme até {prazo}</p>}
      </div>

      <dl className="mb-6 grid gap-x-6 gap-y-3 sm:grid-cols-2">
        <Dado rotulo="Urgência">{c.urgencia}</Dado>
        {c.unidade && <Dado rotulo="Unidade">{c.unidade}</Dado>}
        {c.maquina && <Dado rotulo="Máquina">{c.maquina}</Dado>}
        {c.tecnico && <Dado rotulo="Atendido por">{c.tecnico}</Dado>}
        <Dado rotulo="Aberto em">{formatarDataHoraCliente(new Date(c.abertoEm))}</Dado>
      </dl>

      <section aria-labelledby="portal-descricao" className="mb-6">
        <h2 id="portal-descricao" className="mb-2 text-lg font-semibold">
          Descrição
        </h2>
        <p className="break-words whitespace-pre-line">{c.descricao}</p>
      </section>

      {c.resumoSolucao !== null && (
        <section aria-labelledby="portal-solucao" className="mb-6">
          <h2 id="portal-solucao" className="mb-2 text-lg font-semibold">
            Solução
          </h2>
          <p className="break-words whitespace-pre-line">{c.resumoSolucao}</p>
        </section>
      )}

      <section aria-labelledby="portal-andamento" className="mb-6">
        <h2 id="portal-andamento" className="mb-2 text-lg font-semibold">
          Andamento
        </h2>
        {c.linhaDoTempo.length > 0 ? (
          <ul className="divide-y divide-border rounded-card border border-border">
            {c.linhaDoTempo.map((e, i) => (
              <li
                key={`${e.em}-${i}`}
                className="flex min-w-0 flex-col gap-0.5 px-4 py-2.5 sm:flex-row sm:justify-between sm:gap-4"
              >
                <span className="min-w-0 break-words">{e.texto}</span>
                <time dateTime={e.em} className="shrink-0 text-sm text-muted-foreground">
                  {formatarDataHoraCliente(new Date(e.em))}
                </time>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">Ainda não há atualizações.</p>
        )}
      </section>

      <section aria-labelledby="portal-conversa" className="mb-6">
        <h2 id="portal-conversa" className="mb-2 text-lg font-semibold">
          Conversa
        </h2>
        {c.comentarios.length > 0 ? (
          <ul className="flex flex-col gap-3">
            {c.comentarios.map((m) => (
              <li key={m.id} className="min-w-0 rounded-card border border-border px-4 py-3">
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium break-words">{m.autor}</span>
                  {m.daEquipe && (
                    <span className="rounded-control bg-surface px-2 py-0.5 text-xs font-medium">
                      Equipe
                    </span>
                  )}
                  <time dateTime={m.criadoEm} className="text-muted-foreground">
                    {formatarDataHoraCliente(new Date(m.criadoEm))}
                  </time>
                </p>
                <p className="mt-1 break-words whitespace-pre-line">{m.texto}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">Ainda não há mensagens.</p>
        )}
      </section>
    </article>
  );
}
