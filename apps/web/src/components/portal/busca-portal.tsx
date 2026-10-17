import { Search } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { cn } from '@/lib/utils';

/**
 * The customer's own search, in the top bar (CLAUDE.md §9). It only goes to the portal search
 * page; the results come from the customer's own tickets and machines.
 */
export function BuscaPortal() {
  const [params] = useSearchParams();
  const navegar = useNavigate();
  const idCampo = useId();
  const [texto, setTexto] = useState(() => params.get('q') ?? '');

  const enviar = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const q = texto.trim();
    void navegar(`/meus-chamados/busca?q=${encodeURIComponent(q)}`);
  };

  return (
    <form
      role="search"
      onSubmit={enviar}
      className="order-3 flex w-full min-w-0 gap-2 sm:order-none sm:max-w-md sm:flex-1"
    >
      <label htmlFor={idCampo} className="sr-only">
        Buscar chamados e máquinas
      </label>
      <div className="relative min-w-0 flex-1">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <input
          id={idCampo}
          type="search"
          name="q"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          maxLength={80}
          placeholder="Buscar chamados"
          autoComplete="off"
          className="min-h-11 w-full min-w-0 rounded-control border border-border bg-background pr-3 pl-9 text-base placeholder:text-muted-foreground sm:min-h-9"
        />
      </div>
      <button
        type="submit"
        className={cn(
          'min-h-11 shrink-0 rounded-control bg-accent px-4 font-medium text-accent-foreground hover:bg-accent-hover sm:min-h-9',
        )}
      >
        Buscar
      </button>
    </form>
  );
}
