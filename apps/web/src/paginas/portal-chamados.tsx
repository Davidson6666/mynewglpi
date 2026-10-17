import type { ChamadoPortalResumo } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { CartaoChamado } from '@/components/portal/chamado-portal';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { Cabecalho } from './placeholders';

/** Every ticket of the customer. Closed ones are hidden until "Mostrar encerrados" is checked. */
export function PortalChamados() {
  const [params, setParams] = useSearchParams();
  const encerrados = params.get('encerrados') === 'true';
  const q = useQuery({
    queryKey: ['portal', 'chamados', encerrados ? 'encerrados' : 'abertos'],
    queryFn: () =>
      api<ChamadoPortalResumo[]>(
        `/api/portal/chamados?encerrados=${encerrados ? 'true' : 'false'}`,
      ),
  });

  return (
    <>
      <Cabecalho titulo="Todos os chamados" />
      <label className="mb-4 flex min-h-11 cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          className="size-5 shrink-0 accent-accent"
          checked={encerrados}
          onChange={(e) =>
            setParams(e.target.checked ? { encerrados: 'true' } : {}, { replace: true })
          }
        />
        <span className="font-medium">Mostrar encerrados</span>
      </label>
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data?.length === 0 && (
        <Vazio titulo={encerrados ? 'Nenhum chamado encontrado' : 'Nenhum chamado em aberto'}>
          {encerrados
            ? 'Você ainda não tem chamados.'
            : 'Marque "Mostrar encerrados" para ver o histórico.'}
        </Vazio>
      )}
      {q.data && q.data.length > 0 && (
        <ul className="flex flex-col gap-3">
          {q.data.map((c) => (
            <CartaoChamado key={c.id} chamado={c} />
          ))}
        </ul>
      )}
    </>
  );
}
