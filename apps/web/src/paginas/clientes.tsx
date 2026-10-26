import { formatarCnpj } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Hourglass, Plus, Upload } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { FormCliente } from '@/components/formularios/cliente';
import { Button } from '@/components/ui/button';
import { classeInput } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { tem, useSessao } from '@/lib/sessao';
import type { ClienteResumo } from '@/lib/tipos';
import { Cabecalho } from './placeholders';

export function Clientes() {
  const { data: eu } = useSessao();
  const [busca, setBusca] = useState('');
  const [minhaCarteira, setMinhaCarteira] = useState(false);
  const [inativos, setInativos] = useState(false);
  const [novo, setNovo] = useState(false);

  const params = new URLSearchParams();
  if (busca.trim()) params.set('busca', busca.trim());
  if (minhaCarteira) params.set('carteira', 'minha');
  if (inativos) params.set('inativos', '1');
  const q = useQuery({
    queryKey: ['clientes', params.toString()],
    queryFn: () => api<ClienteResumo[]>(`/api/clientes?${params.toString()}`),
    placeholderData: (anterior) => anterior,
  });

  if (!eu) return null;
  return (
    <>
      <Cabecalho
        titulo="Clientes"
        acoes={
          <div className="flex flex-wrap gap-2">
            {tem(eu, 'importar_cadastros') && (
              <Link
                to="/importar"
                className="inline-flex min-h-11 items-center gap-2 rounded-control border border-border px-4 font-medium no-underline hover:bg-surface sm:min-h-9"
              >
                <Upload className="size-4" aria-hidden />
                Importar planilha
              </Link>
            )}
            {tem(eu, 'cadastrar_clientes') && (
              <Button onClick={() => setNovo(true)}>
                <Plus className="size-4" aria-hidden />
                Novo cliente
              </Button>
            )}
          </div>
        }
      />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <label htmlFor="filtro-clientes" className="sr-only">
          Filtrar clientes
        </label>
        <input
          id="filtro-clientes"
          type="search"
          placeholder="Filtrar por nome, código ou CNPJ"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          className={`${classeInput} sm:max-w-sm`}
        />
        {tem(eu, 'ver_clientes_carteira') && (
          <label className="flex min-h-9 items-center gap-2">
            <input
              type="checkbox"
              checked={minhaCarteira}
              onChange={(e) => setMinhaCarteira(e.target.checked)}
            />
            Só minha carteira
          </label>
        )}
        <label className="flex min-h-9 items-center gap-2">
          <input
            type="checkbox"
            checked={inativos}
            onChange={(e) => setInativos(e.target.checked)}
          />
          Mostrar desativados
        </label>
      </div>

      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data?.length === 0 && (
        <Vazio
          titulo={
            busca || minhaCarteira ? 'Nenhum cliente encontrado' : 'Nenhum cliente cadastrado'
          }
        >
          {tem(eu, 'cadastrar_clientes') &&
            !busca &&
            'Cadastre o primeiro pelo botão "Novo cliente" ou importe uma planilha.'}
        </Vazio>
      )}
      {q.data && q.data.length > 0 && (
        <div className="rounded-card border border-border">
          <div
            aria-hidden
            className="hidden grid-cols-[minmax(0,3fr)_8rem_minmax(0,1.4fr)_1rem] gap-x-4 border-b border-border bg-surface px-4 py-1.5 text-xs font-medium text-muted-foreground md:grid"
          >
            <span>Cliente</span>
            <span>Código</span>
            <span>Máquinas</span>
            <span />
          </div>
          <ul className="divide-y divide-border">
            {q.data.map((c) => (
              <li key={c.id}>
                <Link
                  to={`/clientes/${c.id}`}
                  className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 no-underline hover:bg-surface md:grid-cols-[minmax(0,3fr)_8rem_minmax(0,1.4fr)_1rem]"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {c.nome}
                      {!c.ativo && (
                        <span className="ml-2 rounded-control bg-surface px-1.5 py-0.5 text-xs text-muted-foreground">
                          Desativado
                        </span>
                      )}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {c.nomeFantasia ?? ''}
                      {c.cnpj ? `${c.nomeFantasia ? ' · ' : ''}${formatarCnpj(c.cnpj)}` : ''}
                    </span>
                  </span>
                  <ChevronRight
                    className="size-4 text-muted-foreground md:order-last"
                    aria-hidden
                  />
                  <span className="font-mono text-xs text-muted-foreground">{c.codigoCliente}</span>
                  <span className="tabular col-span-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground md:col-span-1">
                    <span>
                      {c.maquinasAtivas} {c.maquinasAtivas === 1 ? 'máquina' : 'máquinas'}
                      {c.maquinasAtivas > 0 ? ` · ${c.maquinasOnline} online` : ''}
                    </span>
                    {c.maquinasAguardando > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-control bg-[var(--status-aberto-bg)] px-1.5 py-0.5 font-medium text-[var(--status-aberto-fg)]">
                        <Hourglass className="size-3" aria-hidden />
                        {c.maquinasAguardando} aguardando aprovação
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Dialogo aberto={novo} aoFechar={() => setNovo(false)} titulo="Novo cliente">
        <FormCliente aoConcluir={() => setNovo(false)} />
      </Dialogo>
    </>
  );
}
