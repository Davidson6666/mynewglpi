import { useQuery } from '@tanstack/react-query';
import { Building2, Lock, Monitor, Search } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Spinner } from '@/components/ui/spinner';
import { api, mensagemDeErro } from '@/lib/api';
import type { ResultadoBusca } from '@/lib/tipos';

const ROTULO_CORRESPONDENCIA = {
  ip: 'IP',
  usuario: 'Usuário',
  serial: 'Serial',
  patrimonio: 'Patrimônio',
} as const;

function useAtrasado(valor: string, ms: number): string {
  const [v, setV] = useState(valor);
  useEffect(() => {
    const t = setTimeout(() => setV(valor), ms);
    return () => clearTimeout(t);
  }, [valor, ms]);
  return v;
}

/**
 * Global search, always visible in the top bar (CLAUDE.md §9). Results appear while typing,
 * up to 10 per group. The API applies RLS and never returns AnyDesk IDs; machines found
 * through one show only the "dado sensível" flag.
 */
export function BuscaGlobal() {
  const [texto, setTexto] = useState('');
  const [aberta, setAberta] = useState(false);
  const termo = useAtrasado(texto.trim(), 250);
  const raiz = useRef<HTMLDivElement>(null);
  const idResultados = useId();

  const q = useQuery({
    queryKey: ['busca', termo],
    queryFn: () => api<ResultadoBusca>(`/api/busca?q=${encodeURIComponent(termo)}`),
    enabled: termo.length >= 2,
    staleTime: 10_000,
  });

  // Close on outside click or Escape; result links close it on click.
  useEffect(() => {
    const fechar = (e: Event) => {
      if (
        e instanceof KeyboardEvent ? e.key === 'Escape' : !raiz.current?.contains(e.target as Node)
      ) {
        setAberta(false);
      }
    };
    document.addEventListener('click', fechar);
    document.addEventListener('keydown', fechar);
    return () => {
      document.removeEventListener('click', fechar);
      document.removeEventListener('keydown', fechar);
    };
  }, []);

  const mostrar = aberta && termo.length >= 2;
  const vazio = q.data && q.data.clientes.length === 0 && q.data.maquinas.length === 0;

  return (
    <div ref={raiz} className="relative order-last w-full sm:order-none sm:flex-1">
      <form role="search" onSubmit={(e) => e.preventDefault()}>
        <label htmlFor="busca-global" className="sr-only">
          Buscar
        </label>
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            id="busca-global"
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            placeholder="Buscar máquina, IP, usuário, serial, cliente…"
            aria-controls={idResultados}
            aria-expanded={mostrar}
            value={texto}
            onChange={(e) => {
              setTexto(e.target.value);
              setAberta(true);
            }}
            onFocus={() => setAberta(true)}
            className="w-full min-w-0 rounded-control border border-border bg-surface py-2 pr-3 pl-9"
          />
        </div>
      </form>
      {mostrar && (
        <div
          id={idResultados}
          role="region"
          aria-label="Resultados da busca"
          aria-live="polite"
          className="absolute inset-x-0 z-30 mt-1 max-h-[70dvh] overflow-y-auto rounded-card border border-border bg-background p-2 shadow-lg"
        >
          {q.isFetching && !q.data && (
            <p className="flex items-center gap-2 p-2 text-muted-foreground">
              <Spinner /> Buscando…
            </p>
          )}
          {q.isError && <p className="p-2 text-destructive">{mensagemDeErro(q.error)}</p>}
          {vazio && <p className="p-2 text-muted-foreground">Nada encontrado para "{termo}".</p>}
          {q.data && q.data.clientes.length > 0 && (
            <section>
              <h2 className="px-2 pt-1 text-xs font-medium text-muted-foreground">Clientes</h2>
              <ul>
                {q.data.clientes.map((c) => (
                  <li key={c.id}>
                    <Link
                      to={`/clientes/${c.id}`}
                      onClick={() => setAberta(false)}
                      className="flex items-center gap-2 rounded-control px-2 py-2 no-underline hover:bg-surface"
                    >
                      <Building2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 truncate">{c.nome}</span>
                      <span className="ml-auto shrink-0 font-mono text-xs text-muted-foreground">
                        {c.codigoCliente}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {q.data && q.data.maquinas.length > 0 && (
            <section>
              <h2 className="px-2 pt-2 text-xs font-medium text-muted-foreground">Máquinas</h2>
              <ul>
                {q.data.maquinas.map((m) => {
                  const campo =
                    m.correspondencia && m.correspondencia in ROTULO_CORRESPONDENCIA
                      ? (m.correspondencia as keyof typeof ROTULO_CORRESPONDENCIA)
                      : null;
                  const valor =
                    campo === 'ip'
                      ? m.ipInterno
                      : campo === 'usuario'
                        ? m.usuarioAtual
                        : campo === 'serial'
                          ? m.serial
                          : campo === 'patrimonio'
                            ? m.patrimonio
                            : null;
                  return (
                    <li key={m.id}>
                      <Link
                        to={`/maquinas/${m.id}`}
                        onClick={() => setAberta(false)}
                        className="flex gap-2 rounded-control px-2 py-2 no-underline hover:bg-surface"
                      >
                        <Monitor
                          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                          aria-hidden
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{m.nome}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {m.cliente} · {m.unidade}
                            {m.setor ? ` · ${m.setor}` : ''}
                            {campo && valor ? ` · ${ROTULO_CORRESPONDENCIA[campo]}: ${valor}` : ''}
                          </span>
                        </span>
                        {m.sensivel && (
                          <span className="inline-flex h-fit shrink-0 items-center gap-1 rounded-control bg-surface px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                            <Lock className="size-3" aria-hidden />
                            dado sensível
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
