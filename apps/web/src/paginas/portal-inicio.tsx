import type { InicioPortal } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { CartaoChamado } from '@/components/portal/chamado-portal';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { Cabecalho } from './placeholders';

const classeBotaoSecundario =
  'inline-flex min-h-11 items-center justify-center rounded-control border border-border bg-background px-4 font-medium no-underline hover:bg-surface sm:min-h-9';

/** Customer home: what needs the customer first, then what is in progress. */
export function PortalInicio() {
  const q = useQuery({
    queryKey: ['portal', 'inicio'],
    queryFn: () => api<InicioPortal>('/api/portal/inicio'),
  });

  return (
    <>
      <Cabecalho
        titulo="Meus chamados"
        acoes={
          <Link to="/meus-chamados/todos" className={classeBotaoSecundario}>
            Ver todos os chamados
          </Link>
        }
      />
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data?.vazio && (
        <Vazio titulo="Nenhum chamado em aberto">
          Os chamados encerrados continuam em Ver todos os chamados.
        </Vazio>
      )}
      {q.data && !q.data.vazio && (
        <>
          <section aria-labelledby="portal-precisa-acao" className="mb-8">
            <h2 id="portal-precisa-acao" className="mb-3 text-lg font-semibold">
              Precisa da sua ação
            </h2>
            {q.data.precisaDeAcao.length > 0 ? (
              <ul className="flex flex-col gap-3">
                {q.data.precisaDeAcao.map((c) => (
                  <CartaoChamado key={c.id} chamado={c} />
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">Nenhum chamado espera por você agora.</p>
            )}
          </section>
          <section aria-labelledby="portal-em-andamento">
            <h2 id="portal-em-andamento" className="mb-3 text-lg font-semibold">
              Em andamento
            </h2>
            {q.data.emAndamento.length > 0 ? (
              <ul className="flex flex-col gap-3">
                {q.data.emAndamento.map((c) => (
                  <CartaoChamado key={c.id} chamado={c} />
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">Nenhum chamado em andamento.</p>
            )}
          </section>
        </>
      )}
    </>
  );
}
