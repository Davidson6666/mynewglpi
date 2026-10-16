import { ROTULO_VISAO, type SessaoUsuario } from '@glpi/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, LogOut, Mail, Search } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, useNavigate } from 'react-router';
import { api } from '@/lib/api';
import { CAMINHO_VISAO, CHAVE_SESSAO, tem } from '@/lib/sessao';
import { aplicarTema, lerTema, ouvirTemaDeOutrasAbas, type Tema } from '@/lib/tema';
import { cn } from '@/lib/utils';
import { Logo } from './logo';

/** Authenticated shell: top bar with logo, global search, view switch and user menu. */
export function Casca({ usuario, children }: { usuario: SessaoUsuario; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-t-4 border-brand border-b border-b-border bg-background">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2">
          <Link to="/" className="h-9 shrink-0 no-underline" aria-label="Início">
            <Logo className="h-full" />
          </Link>
          <BuscaGlobal />
          <MenuUsuario usuario={usuario} />
        </div>
        {usuario.visoes.length > 1 && <AlternarVisao usuario={usuario} />}
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
    </div>
  );
}

function BuscaGlobal() {
  const [aviso, setAviso] = useState(false);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    setAviso(true);
  };
  return (
    // Always visible as the main navigation path (CLAUDE.md §9). Results arrive with stage 2.
    <form role="search" onSubmit={enviar} className="order-last w-full sm:order-none sm:flex-1">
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
          placeholder="Buscar chamados, clientes, máquinas…"
          className="w-full min-w-0 rounded-control border border-border bg-surface py-2 pr-3 pl-9"
          onChange={() => setAviso(false)}
        />
      </div>
      {aviso && (
        <p role="status" className="mt-1 text-xs text-muted-foreground">
          A busca fica disponível quando os cadastros chegarem.
        </p>
      )}
    </form>
  );
}

function AlternarVisao({ usuario }: { usuario: SessaoUsuario }) {
  return (
    <nav aria-label="Alternar visão" className="border-t border-border">
      <ul className="mx-auto flex max-w-6xl gap-1 px-4 py-1.5">
        {usuario.visoes.map((v) => (
          <li key={v} className="min-w-0 flex-1 sm:flex-none">
            <NavLink
              to={CAMINHO_VISAO[v]}
              className={({ isActive }) =>
                cn(
                  'block rounded-control px-3 py-1.5 text-center font-medium no-underline',
                  isActive
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted-foreground hover:bg-surface',
                )
              }
            >
              {ROTULO_VISAO[v]}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

const OPCOES_TEMA: { valor: Tema; rotulo: string }[] = [
  { valor: 'system', rotulo: 'Igual ao sistema' },
  { valor: 'light', rotulo: 'Claro' },
  { valor: 'dark', rotulo: 'Escuro' },
];

function MenuUsuario({ usuario }: { usuario: SessaoUsuario }) {
  const [tema, setTema] = useState<Tema>(lerTema);
  const [saindo, setSaindo] = useState(false);
  const detalhes = useRef<HTMLDetailsElement>(null);
  const queryClient = useQueryClient();
  const navegar = useNavigate();

  useEffect(() => ouvirTemaDeOutrasAbas(setTema), []);

  // Close the menu on outside click or Escape.
  useEffect(() => {
    const fechar = (e: Event) => {
      const d = detalhes.current;
      if (!d?.open) return;
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !d.contains(e.target as Node)) {
        d.open = false;
      }
    };
    document.addEventListener('click', fechar);
    document.addEventListener('keydown', fechar);
    return () => {
      document.removeEventListener('click', fechar);
      document.removeEventListener('keydown', fechar);
    };
  }, []);

  const sair = async () => {
    setSaindo(true);
    try {
      await api('/api/auth/logout', { metodo: 'POST', corpo: {} });
    } finally {
      // Navigate first and wait for it (router navigations are transitions): clearing the
      // session while still on a protected page would redirect as if it had expired.
      await navegar('/entrar', { replace: true });
      queryClient.setQueryData(CHAVE_SESSAO, null);
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== CHAVE_SESSAO[0] });
    }
  };

  return (
    <details ref={detalhes} className="relative ml-auto">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-control px-2 hover:bg-surface sm:min-h-9 [&::-webkit-details-marker]:hidden">
        <span className="max-w-40 truncate font-medium">{usuario.nome}</span>
        <ChevronDown className="size-4 shrink-0" aria-hidden />
      </summary>
      <div className="absolute right-0 z-20 mt-1 w-64 max-w-[calc(100vw-2rem)] rounded-card border border-border bg-background p-2 shadow-lg">
        <p className="truncate px-2 pt-1 font-medium">{usuario.nome}</p>
        <p className="truncate px-2 pb-2 text-xs text-muted-foreground">{usuario.email}</p>
        {tem(usuario, 'convidar_usuarios') && !tem(usuario, 'gerenciar_usuarios') && (
          <Link
            to="/convites"
            className="flex items-center gap-2 rounded-control px-2 py-2 no-underline hover:bg-surface"
            onClick={() => {
              if (detalhes.current) detalhes.current.open = false;
            }}
          >
            <Mail className="size-4" aria-hidden />
            Convidar usuários
          </Link>
        )}
        <fieldset className="mt-1 border-t border-border px-2 pt-2">
          <legend className="sr-only">Aparência</legend>
          <p className="mb-1 text-xs font-medium text-muted-foreground" aria-hidden>
            Aparência
          </p>
          {OPCOES_TEMA.map((o) => (
            <label key={o.valor} className="flex min-h-9 cursor-pointer items-center gap-2">
              <input
                type="radio"
                name="tema"
                value={o.valor}
                checked={tema === o.valor}
                onChange={() => {
                  aplicarTema(o.valor);
                  setTema(o.valor);
                }}
              />
              {o.rotulo}
            </label>
          ))}
        </fieldset>
        <button
          type="button"
          onClick={() => void sair()}
          disabled={saindo}
          className="mt-1 flex w-full items-center gap-2 rounded-control border-t border-border px-2 py-2 text-left hover:bg-surface"
        >
          <LogOut className="size-4" aria-hidden />
          Sair
        </button>
      </div>
    </details>
  );
}
