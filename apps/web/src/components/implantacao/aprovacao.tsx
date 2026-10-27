import type { MaquinaPendente } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/dialogo';
import { QuemUsa } from '@/components/maquinas/quem-usa';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { tem, useSessao } from '@/lib/sessao';
import { formatarDataHora } from '@/lib/utils';

/** What changes when a machine is approved or refused: the lists, the counts, the search and the machine itself. */
function consultasAfetadas(maquinaId: string, clienteId: string) {
  return [
    ['maquinas-pendentes'],
    ['maquinas'],
    ['maquina', maquinaId],
    ['historico', maquinaId],
    ['cliente', clienteId],
    ['clientes'],
    ['busca'],
  ];
}

/** "Aprovar" and "Recusar" of one machine that came from an installer. */
export function AcoesDeAprovacao({
  maquinaId,
  clienteId,
  nome,
}: {
  maquinaId: string;
  clienteId: string;
  nome: string;
}) {
  const [recusando, setRecusando] = useState(false);
  const afetadas = consultasAfetadas(maquinaId, clienteId);
  const aprovar = useEnvio(
    () => api(`/api/maquinas/${maquinaId}/aprovar`, { metodo: 'POST', corpo: {} }),
    afetadas,
  );
  const recusar = useEnvio(
    () => api(`/api/maquinas/${maquinaId}/recusar`, { metodo: 'POST', corpo: {} }),
    afetadas,
    () => setRecusando(false),
  );
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button
          tamanho="pequeno"
          carregando={aprovar.isPending}
          onClick={() => aprovar.mutate(undefined)}
          aria-label={`Aprovar a máquina ${nome}`}
        >
          Aprovar
        </Button>
        <Button
          variante="secundario"
          tamanho="pequeno"
          onClick={() => setRecusando(true)}
          aria-label={`Recusar a máquina ${nome}`}
        >
          Recusar
        </Button>
      </div>
      {aprovar.erroGeral && (
        <p className="mt-1 w-full text-xs text-destructive">{mensagemDeErro(aprovar.erroGeral)}</p>
      )}
      <Dialogo
        aberto={recusando}
        aoFechar={() => setRecusando(false)}
        titulo="Recusar esta máquina?"
      >
        <p className="mb-4">
          A máquina <strong className="break-words">{nome}</strong> será desativada e o agente dela
          para de enviar dados na hora. Nada é apagado: o histórico fica guardado. O cliente nunca
          chega a ver essa máquina.
        </p>
        {recusar.erroGeral && (
          <Alerta tipo="erro" className="mb-4">
            {mensagemDeErro(recusar.erroGeral)}
          </Alerta>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variante="secundario" onClick={() => setRecusando(false)}>
            Cancelar
          </Button>
          <Button
            variante="destrutivo"
            carregando={recusar.isPending}
            onClick={() => recusar.mutate(undefined)}
          >
            Recusar máquina
          </Button>
        </div>
      </Dialogo>
    </>
  );
}

/** Opens only when asked, so the list of pending machines does not fetch the names of every machine at once. */
function QuemUsaNaAprovacao({ maquinaId }: { maquinaId: string }) {
  const [aberto, setAberto] = useState(false);
  return (
    <details
      className="mt-2 w-full"
      onToggle={(e) => setAberto((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="cursor-pointer text-xs font-medium">
        Quem usa este computador (ligar às contas do portal)
      </summary>
      <div className="mt-2">{aberto && <QuemUsa maquinaId={maquinaId} titulo={false} />}</div>
    </details>
  );
}

/**
 * The machines that came from an installer and wait for the team (customers never see them). With `clienteId` only that
 * customer's; without it, every customer in the portfolio of who asks. Nothing is drawn when there is nothing to approve.
 */
export function MaquinasPendentes({ clienteId }: { clienteId?: string }) {
  const { data: eu } = useSessao();
  const pode = eu ? tem(eu, 'cadastrar_maquinas') : false;
  const q = useQuery({
    queryKey: ['maquinas-pendentes'],
    queryFn: () => api<MaquinaPendente[]>('/api/maquinas-pendentes'),
    enabled: pode,
    // A technician installing at the customer's place: the new machine shows up without reloading the page.
    refetchInterval: 60_000,
  });
  if (!pode) return null;
  if (q.isPending) return <Carregando />;
  if (q.isError) {
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  }
  const lista = clienteId ? q.data.filter((m) => m.clienteId === clienteId) : q.data;
  if (lista.length === 0) return null;
  const idTitulo = `pendentes-${clienteId ?? 'todas'}`;
  return (
    <section
      aria-labelledby={idTitulo}
      className="rounded-card border border-border bg-surface p-4"
    >
      <h2 id={idTitulo} className="font-semibold">
        Máquinas aguardando aprovação ({lista.length})
      </h2>
      <p className="mb-3 text-xs text-muted-foreground">
        Elas se cadastraram sozinhas com o código de implantação. O cliente só vê a máquina depois
        que você aprovar. Confira se o nome e a unidade fazem sentido.
      </p>
      <ul className="flex flex-col divide-y divide-border">
        {lista.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0">
              <Link to={`/maquinas/${m.id}`} className="block font-medium break-words">
                {m.nome}
              </Link>
              <span className="block text-xs text-muted-foreground break-words">
                {[
                  !clienteId && m.clienteNome,
                  m.unidadeNome,
                  m.sistemaOperacional,
                  m.ipInterno,
                  `Instalada em ${formatarDataHora(m.criadaEm)}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <AcoesDeAprovacao maquinaId={m.id} clienteId={m.clienteId} nome={m.nome} />
            <QuemUsaNaAprovacao maquinaId={m.id} />
          </li>
        ))}
      </ul>
    </section>
  );
}
