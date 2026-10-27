import type { ArtigoResumo, VisibilidadeArtigo } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Globe, Lock, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Campo, Selecao } from '@/components/ui/campo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { cn, formatarData } from '@/lib/utils';
import { Cabecalho } from './placeholders';

type Filtro = 'todos' | VisibilidadeArtigo | 'para_revisar' | 'arquivados';

const FILTROS: { valor: Filtro; rotulo: string }[] = [
  { valor: 'todos', rotulo: 'Todos' },
  { valor: 'interno', rotulo: 'Internos' },
  { valor: 'publico', rotulo: 'Públicos' },
  { valor: 'para_revisar', rotulo: 'Para revisar' },
  { valor: 'arquivados', rotulo: 'Arquivados' },
];

function parametros(busca: string, filtro: Filtro): string {
  const p = new URLSearchParams();
  if (busca.trim()) p.set('busca', busca.trim());
  if (filtro === 'interno' || filtro === 'publico') p.set('visibilidade', filtro);
  if (filtro === 'para_revisar') p.set('paraRevisar', 'true');
  if (filtro === 'arquivados') p.set('arquivados', 'true');
  return p.toString();
}

/** The knowledge base of the team: search, filters and the warning for what has not been reviewed in six months. */
export function Artigos() {
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const q = useQuery({
    queryKey: ['artigos', busca, filtro],
    queryFn: () => api<ArtigoResumo[]>(`/api/artigos?${parametros(busca, filtro)}`),
  });
  const lista = (q.data ?? []).filter((a) => filtro !== 'arquivados' || a.arquivado);
  return (
    <>
      <Cabecalho
        titulo="Base de conhecimento"
        acoes={
          <Link
            to="/artigos/novo"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-control bg-accent px-4 font-medium text-accent-foreground no-underline hover:bg-accent-hover sm:min-h-9"
          >
            <Plus className="size-4" aria-hidden />
            Novo artigo
          </Link>
        }
      />
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
        <Campo
          rotulo="Buscar no título e no texto"
          type="search"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          autoComplete="off"
        />
        <Selecao
          rotulo="Mostrar"
          value={filtro}
          onChange={(e) => setFiltro(e.target.value as Filtro)}
        >
          {FILTROS.map((f) => (
            <option key={f.valor} value={f.valor}>
              {f.rotulo}
            </option>
          ))}
        </Selecao>
      </div>
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data && lista.length === 0 && (
        <Vazio titulo="Nenhum artigo por aqui.">
          Escreva um artigo novo, ou crie um a partir de um chamado resolvido.
        </Vazio>
      )}
      <ul className="flex flex-col divide-y divide-border rounded-card border border-border empty:hidden">
        {lista.map((a) => (
          <li key={a.id}>
            <Link
              to={`/artigos/${a.id}`}
              className="flex flex-col gap-1 p-3 no-underline hover:bg-surface"
            >
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-medium break-words">{a.titulo}</span>
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-control px-1.5 py-0.5 text-xs font-medium',
                    a.visibilidade === 'publico'
                      ? 'bg-[var(--status-resolvido-bg)] text-[var(--status-resolvido-fg)]'
                      : 'bg-[var(--status-fechado-bg)] text-[var(--status-fechado-fg)]',
                  )}
                >
                  {a.visibilidade === 'publico' ? (
                    <Globe className="size-3" aria-hidden />
                  ) : (
                    <Lock className="size-3" aria-hidden />
                  )}
                  {a.visibilidade === 'publico' ? 'Público' : 'Interno'}
                </span>
                {a.arquivado && (
                  <span className="rounded-control bg-surface px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                    Arquivado
                  </span>
                )}
                {a.paraRevisar && (
                  <span className="inline-flex items-center gap-1 rounded-control bg-[var(--status-atrasado-bg)] px-1.5 py-0.5 text-xs font-medium text-[var(--status-atrasado-fg)]">
                    <AlertTriangle className="size-3" aria-hidden />
                    Revisar (mais de 6 meses)
                  </span>
                )}
              </span>
              <span className="text-xs text-muted-foreground break-words">
                {[
                  a.cliente ?? 'Geral',
                  a.categoria,
                  `Responsável: ${a.responsavel}`,
                  `Atualizado em ${formatarData(a.atualizadoEm)}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">
        Público: o cliente lê no portal. Interno: só a equipe.
      </p>
    </>
  );
}
