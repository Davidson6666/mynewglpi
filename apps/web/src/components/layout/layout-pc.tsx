import type { SessaoUsuario } from '@glpi/shared';
import { Link, NavLink, Navigate, Outlet } from 'react-router';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { mensagemDeErro } from '@/lib/api';
import { useSessao } from '@/lib/sessao';
import { cn } from '@/lib/utils';
import { Logo } from './logo';

const classeAba = ({ isActive }: { isActive: boolean }) =>
  cn(
    'rounded-control px-3 py-2 text-sm font-medium no-underline',
    isActive ? 'bg-foreground text-background' : 'text-foreground hover:bg-surface',
  );

/** The session of the computer ended (or never began): the way back is the shortcut, there is no login. */
function SessaoDoPcAcabou() {
  return (
    <div className="flex min-h-dvh flex-col border-t-4 border-brand">
      <main className="mx-auto flex w-full max-w-sm flex-1 flex-col px-4 pt-10 pb-8 sm:pt-16">
        <Logo className="mb-8 h-12 self-center" />
        <h1 className="mb-2 text-xl font-semibold">Abra pelo atalho</h1>
        <p className="mb-4 text-muted-foreground">
          Esta página só abre pelo atalho <strong>&quot;Abrir chamado Cybertec&quot;</strong> da
          área de trabalho do computador. Se ele já foi clicado e esta mensagem voltou, clique de
          novo.
        </p>
        <Link to="/emergencia" className="text-sm underline">
          Sem internet ou sem atalho? Veja como falar com a equipe
        </Link>
      </main>
    </div>
  );
}

function CascaDoPc({
  sessao,
}: {
  sessao: SessaoUsuario & { maquina: { id: string; nome: string } };
}) {
  return (
    <div className="flex min-h-dvh flex-col border-t-4 border-brand">
      <header className="border-b border-border">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <Logo className="h-10" />
            <p className="min-w-0 text-right text-sm">
              <span className="block text-muted-foreground">Computador</span>
              <span className="block font-medium break-words">{sessao.maquina.nome}</span>
            </p>
          </div>
          <nav aria-label="Chamados deste computador" className="flex flex-wrap gap-1">
            <NavLink to="/pc/novo" className={classeAba}>
              Abrir chamado
            </NavLink>
            <NavLink to="/pc/chamados" end className={classeAba}>
              Chamados deste computador
            </NavLink>
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-2xl min-w-0 flex-1 px-4 py-6">
        <Outlet />
      </main>
      <footer className="px-4 pb-6 text-center text-xs text-muted-foreground">
        <p>Cybertec Soluções em Informática</p>
        {/* The team shares the browser with the computer's session on a visit: the way out is the usual sign-in (it replaces this session). */}
        <p className="mt-1">
          <Link to="/entrar" className="underline">
            Sou da equipe Cybertec: entrar
          </Link>
        </p>
      </footer>
    </div>
  );
}

/** Layout of the pages of the computer: only a session of a COMPUTER enters; a person of the customer goes to the usual portal. */
export function ProtegidaPc() {
  const { data, isPending, error, refetch } = useSessao();
  if (isPending) return <Carregando />;
  if (error) {
    return <ErroAoCarregar mensagem={mensagemDeErro(error)} tentarDeNovo={() => void refetch()} />;
  }
  if (!data) return <SessaoDoPcAcabou />;
  if (!data.maquina) return <Navigate to="/" replace />;
  return <CascaDoPc sessao={{ ...data, maquina: data.maquina }} />;
}
