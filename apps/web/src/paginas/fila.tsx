import { numeroExibido } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import {
  BadgeClienteRespondeu,
  BadgeStatus,
  Prazo,
  Urgencia,
  estaAtrasado,
  useAgora,
} from '@/components/chamados/marcadores';
import { NovoChamado } from '@/components/chamados/novo-chamado';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { tem, useSessao } from '@/lib/sessao';
import type { ChamadoFila } from '@/lib/tipos';
import { cn } from '@/lib/utils';
import { Cabecalho } from './placeholders';

const FILTROS = [
  { valor: '', rotulo: 'Todos os abertos' },
  { valor: 'meus', rotulo: 'Meus' },
  { valor: 'minha_carteira', rotulo: 'Minha carteira' },
  { valor: 'sem_responsavel', rotulo: 'Sem responsável' },
  { valor: 'atrasados', rotulo: 'Atrasados' },
] as const;

/** Technician queue: confirmed urgency first, then waiting time; countdown per ticket. */
export function Fila() {
  const { data: eu } = useSessao();
  const [filtro, setFiltro] = useState<(typeof FILTROS)[number]['valor']>('');
  const [novo, setNovo] = useState(false);
  const agora = useAgora();
  const q = useQuery({
    queryKey: ['chamados', 'fila', filtro],
    queryFn: () => api<ChamadoFila[]>(`/api/chamados${filtro ? `?filtro=${filtro}` : ''}`),
    refetchInterval: 60_000,
  });
  const assumir = useEnvio(
    (id: string) => api(`/api/chamados/${id}/assumir`, { metodo: 'POST', corpo: {} }),
    [['chamados']],
  );

  if (!eu) return null;
  return (
    <>
      <Cabecalho
        titulo="Fila de chamados"
        acoes={
          tem(eu, 'abrir_chamados') && (
            <Button onClick={() => setNovo(true)}>
              <Plus className="size-4" aria-hidden />
              Abrir chamado
            </Button>
          )
        }
      />
      <div role="group" aria-label="Filtrar fila" className="mb-4 flex flex-wrap gap-1">
        {FILTROS.map((f) => (
          <button
            key={f.valor}
            type="button"
            aria-pressed={filtro === f.valor}
            onClick={() => setFiltro(f.valor)}
            className={cn(
              'min-h-9 rounded-control border px-3 text-sm font-medium',
              filtro === f.valor
                ? 'border-accent bg-accent text-accent-foreground'
                : 'border-border hover:bg-surface',
            )}
          >
            {f.rotulo}
          </button>
        ))}
      </div>
      {assumir.error && <ErroAoCarregar mensagem={mensagemDeErro(assumir.error)} />}
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data?.length === 0 && (
        <Vazio titulo="Nenhum chamado aqui">
          {filtro ? 'Nada com esse filtro agora.' : 'A fila está vazia.'}
        </Vazio>
      )}
      {q.data && q.data.length > 0 && (
        <ul className="divide-y divide-border rounded-card border border-border">
          {q.data.map((c) => {
            const atrasado = estaAtrasado(c, agora);
            return (
              <li
                key={c.id}
                className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4"
              >
                <Link to={`/chamados/${c.id}`} className="min-w-0 flex-1 no-underline">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-muted-foreground">
                      {numeroExibido(c.codigoCliente, c.numero)}
                    </span>
                    <BadgeStatus status={c.status} atrasado={atrasado} />
                    {c.clienteRespondeu && <BadgeClienteRespondeu />}
                    <Urgencia urgencia={c.urgenciaConfirmada ?? c.urgenciaDeclarada} />
                  </span>
                  <span className="mt-1 block truncate font-medium">{c.titulo}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {c.cliente}
                    {c.maquina ? ` · ${c.maquina}` : ''}
                    {` · ${c.responsavel ?? 'sem responsável'}`}
                  </span>
                  <Prazo c={c} agora={agora} />
                </Link>
                {!c.responsavelId && tem(eu, 'atender_chamados') && (
                  <Button
                    variante="secundario"
                    tamanho="pequeno"
                    className="self-start sm:self-center"
                    carregando={assumir.isPending && assumir.variables === c.id}
                    onClick={() => assumir.mutate(c.id)}
                  >
                    Assumir
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Dialogo aberto={novo} aoFechar={() => setNovo(false)} titulo="Abrir chamado">
        <NovoChamado aoConcluir={() => setNovo(false)} />
      </Dialogo>
    </>
  );
}
