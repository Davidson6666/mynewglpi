import { ROTULO_VISAO, type SessaoUsuario } from '@glpi/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Clock, Link2, LogOut, Mail, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useNavigate } from 'react-router';
import { BannerInstalacao } from '@/components/portal/banner-instalacao';
import { BuscaPortal } from '@/components/portal/busca-portal';
import { SinoPortal } from '@/components/portal/sino-portal';
import { api } from '@/lib/api';
import { limparCachesAoSair } from '@/lib/pwa';
import { encerrarRascunho } from '@/lib/rascunho';
import { CAMINHO_VISAO, CHAVE_SESSAO, saida, tem } from '@/lib/sessao';
import { aplicarTema, lerTema, ouvirTemaDeOutrasAbas, type Tema } from '@/lib/tema';
import { cn } from '@/lib/utils';
import { BuscaGlobal } from './busca-global';
import { Logo } from './logo';
import { SinoNotificacoes } from './notificacoes';

/** Authenticated shell: top bar with logo, global search, view switch and user menu. */
export function Casca({ usuario, children }: { usuario: SessaoUsuario; children: ReactNode }) {
  // Customers get no team tools: their search covers only their own tickets and machines, and
  // the bell is the team's. The team keeps the global search exactly as it was.
  const equipe = usuario.tipo === 'equipe';
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-t-4 border-brand border-b border-b-border bg-background">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2">
          <Link to="/" className="h-9 shrink-0 no-underline" aria-label="Início">
            <Logo className="h-full" />
          </Link>
          {equipe ? <BuscaGlobal /> : <BuscaPortal />}
          <div className="ml-auto flex items-center gap-1">
            {equipe ? <SinoNotificacoes /> : <SinoPortal />}
            <MenuUsuario usuario={usuario} />
          </div>
        </div>
        <Navegacao usuario={usuario} />
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
      <footer className="mx-auto w-full max-w-6xl px-4 pb-6 text-center text-sm">
        <Link
          to="/emergencia"
          className="inline-flex min-h-11 items-center justify-center text-muted-foreground underline-offset-2 hover:underline sm:min-h-9"
        >
          Sem internet? Contato de emergência
        </Link>
      </footer>
      <BannerInstalacao />
    </div>
  );
}

const classeLink = ({ isActive }: { isActive: boolean }) =>
  cn(
    'block rounded-control px-3 py-1.5 text-center font-medium no-underline',
    isActive ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-surface',
  );

/** View switch (who has more than one home view) and the records sections. */
function Navegacao({ usuario }: { usuario: SessaoUsuario }) {
  if (usuario.tipo === 'cliente') return <NavegacaoPortal usuario={usuario} />;
  const secoes = [
    {
      para: '/clientes',
      rotulo: 'Clientes',
      mostrar: tem(usuario, 'ver_clientes_carteira', 'ver_todos_clientes'),
    },
    { para: '/carteira', rotulo: 'Carteira', mostrar: tem(usuario, 'gerenciar_carteira') },
    { para: '/artigos', rotulo: 'Artigos', mostrar: tem(usuario, 'atender_chamados') },
    {
      para: '/relatorios',
      rotulo: 'Relatórios',
      mostrar: tem(usuario, 'ver_relatorios', 'atender_chamados'),
    },
    { para: '/frota', rotulo: 'Frota', mostrar: tem(usuario, 'ver_relatorios') },
    { para: '/precos', rotulo: 'Preços', mostrar: tem(usuario, 'fazer_orcamentos') },
    { para: '/problemas', rotulo: 'Problemas', mostrar: tem(usuario, 'ver_maquinas') },
    { para: '/lotes', rotulo: 'Lotes', mostrar: tem(usuario, 'ver_maquinas') },
    { para: '/importar', rotulo: 'Importar', mostrar: tem(usuario, 'importar_cadastros') },
    {
      para: '/lgpd',
      rotulo: 'Solicitações LGPD',
      mostrar: tem(usuario, 'atender_solicitacoes_lgpd'),
    },
  ].filter((s) => s.mostrar);
  if (usuario.visoes.length < 2 && secoes.length === 0) return null;
  return (
    <div className="border-t border-border">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 px-4 py-1.5">
        {usuario.visoes.length > 1 && <AlternarVisao usuario={usuario} />}
        {secoes.length > 0 && (
          <nav aria-label="Cadastros">
            <ul className="flex flex-wrap gap-1">
              {secoes.map((s) => (
                <li key={s.para}>
                  <NavLink to={s.para} className={classeLink}>
                    {s.rotulo}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
    </div>
  );
}

const classeLinkPortal = ({ isActive }: { isActive: boolean }) =>
  cn(
    'inline-flex min-h-11 items-center rounded-control px-3 font-medium no-underline sm:min-h-9',
    isActive ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-surface',
  );

/**
 * Customer sections: my tickets, my machines, my company, my data and, for the manager, my team
 * and the access panel.
 */
function NavegacaoPortal({ usuario }: { usuario: SessaoUsuario }) {
  const itens = [
    { para: '/meus-chamados', rotulo: 'Meus chamados', mostrar: true },
    { para: '/minhas-maquinas', rotulo: 'Minhas máquinas', mostrar: true },
    { para: '/minha-empresa', rotulo: 'Minha empresa', mostrar: true },
    { para: '/meus-dados', rotulo: 'Meus dados', mostrar: true },
    {
      para: '/minha-equipe',
      rotulo: 'Minha equipe',
      mostrar: tem(usuario, 'gerenciar_equipe_cliente'),
    },
    {
      para: '/acessos',
      rotulo: 'Acessos',
      mostrar: tem(usuario, 'gerenciar_equipe_cliente'),
    },
  ].filter((i) => i.mostrar);
  return (
    <div className="border-t border-border">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 px-4 py-1">
        <nav aria-label="Portal">
          <ul className="flex flex-wrap gap-1">
            {itens.map((i) => (
              <li key={i.para}>
                <NavLink to={i.para} className={classeLinkPortal}>
                  {i.rotulo}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </div>
  );
}

function AlternarVisao({ usuario }: { usuario: SessaoUsuario }) {
  return (
    <nav aria-label="Alternar visão">
      <ul className="flex flex-wrap gap-1">
        {usuario.visoes.map((v) => (
          <li key={v}>
            <NavLink to={CAMINHO_VISAO[v]} className={classeLink}>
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
    // The customer's unsent ticket draft stays on this device only while logged in: delete it
    // before the logout call, so the next person on this device never sees it.
    encerrarRascunho(usuario.id);
    // Nothing of this account may stay in a cache of this device (the worker keeps none; this is
    // the second lock). Never blocks the logout.
    void limparCachesAoSair();
    saida.emAndamento = true;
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
    <details ref={detalhes} className="relative">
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
        {tem(usuario, 'gerenciar_expediente') && (
          <Link
            to="/configuracoes/expediente"
            className="flex items-center gap-2 rounded-control px-2 py-2 no-underline hover:bg-surface"
            onClick={() => {
              if (detalhes.current) detalhes.current.open = false;
            }}
          >
            <Clock className="size-4" aria-hidden />
            Expediente e prazos
          </Link>
        )}
        {tem(usuario, 'gerenciar_configuracoes') && (
          <Link
            to="/configuracoes/agente"
            className="flex items-center gap-2 rounded-control px-2 py-2 no-underline hover:bg-surface"
            onClick={() => {
              if (detalhes.current) detalhes.current.open = false;
            }}
          >
            <RefreshCw className="size-4" aria-hidden />
            Versões do agente
          </Link>
        )}
        {tem(usuario, 'gerenciar_configuracoes') && (
          <Link
            to="/configuracoes/bling"
            className="flex items-center gap-2 rounded-control px-2 py-2 no-underline hover:bg-surface"
            onClick={() => {
              if (detalhes.current) detalhes.current.open = false;
            }}
          >
            <Link2 className="size-4" aria-hidden />
            Bling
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
