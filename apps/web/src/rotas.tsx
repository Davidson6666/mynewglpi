import type { Permissao, Visao } from '@glpi/shared';
import type { ReactNode } from 'react';
import { createBrowserRouter, Navigate, Outlet, useLocation } from 'react-router';
import { Casca } from './components/layout/casca';
import { ProtegidaPc } from './components/layout/layout-pc';
import { TelaPublica } from './components/layout/tela-publica';
import { Carregando, ErroAoCarregar } from './components/ui/estados';
import { mensagemDeErro } from './lib/api';
import { CAMINHO_VISAO, saida, tem, useSessao } from './lib/sessao';
import { Carteira } from './paginas/carteira';
import { Cliente } from './paginas/cliente';
import { Clientes } from './paginas/clientes';
import { Convite } from './paginas/convite';
import { Importar } from './paginas/importar';
import { Artigo } from './paginas/artigo';
import { Artigos } from './paginas/artigos';
import { PortalArtigo } from './paginas/portal-artigo';
import { IrParaMaquinaDoQr } from './paginas/qr';
import { PaginaDeProblemas } from './components/diagnostico/diagnostico';
import { Precos } from './paginas/precos';
import { Frota } from './paginas/frota';
import { Ajuda } from './paginas/ajuda';
import { Lotes } from './paginas/lotes';
import { Relatorios } from './paginas/relatorios';
import { Maquina } from './paginas/maquina';
import { Convites } from './paginas/convites';
import { Entrar } from './paginas/entrar';
import { Emergencia } from './paginas/emergencia';
import { Chamado } from './paginas/chamado';
import { AgenteVersoes } from './paginas/agente-versoes';
import { Bling } from './paginas/bling';
import { OrcamentoPagina } from './paginas/orcamento';
import { Expediente } from './paginas/expediente';
import { Fila } from './paginas/fila';
import { Painel, SemAcesso } from './paginas/placeholders';
import { PortalAcessos } from './paginas/portal-acessos';
import { PortalChamado } from './paginas/portal-chamado';
import { PortalBusca } from './paginas/portal-busca';
import { PortalMeusDados } from './paginas/portal-meus-dados';
import { LgpdEquipe } from './paginas/lgpd-equipe';
import { PortalChamados } from './paginas/portal-chamados';
import { PortalEmpresa } from './paginas/portal-empresa';
import { PortalEquipe } from './paginas/portal-equipe';
import { PortalInicio } from './paginas/portal-inicio';
import { PortalMaquina } from './paginas/portal-maquina';
import { PortalMaquinas } from './paginas/portal-maquinas';
import { PortalNovoChamado } from './paginas/portal-novo-chamado';
import { PcChamados } from './paginas/pc-chamados';
import { PcEntrar } from './paginas/pc-entrar';
import { PcNovoChamado } from './paginas/pc-novo-chamado';
import { RecuperarSenha } from './paginas/recuperar-senha';
import { RedefinirSenha } from './paginas/redefinir-senha';
import { UsuarioDetalhe } from './paginas/usuario-detalhe';
import { Usuarios } from './paginas/usuarios';

function Protegida() {
  const { data, isPending, error, refetch } = useSessao();
  const local = useLocation();
  if (isPending) return <Carregando />;
  if (error)
    return <ErroAoCarregar mensagem={mensagemDeErro(error)} tentarDeNovo={() => void refetch()} />;
  if (!data) {
    const volta =
      local.pathname === '/' || saida.emAndamento
        ? ''
        : `?volta=${encodeURIComponent(local.pathname + local.search)}`;
    return <Navigate to={`/entrar${volta}`} replace />;
  }
  // The session of a COMPUTER (the shortcut "Abrir chamado") has its own pages.
  if (data.maquina) return <Navigate to="/pc/novo" replace />;
  return (
    <Casca usuario={data}>
      <Outlet />
    </Casca>
  );
}

function Inicio() {
  const { data } = useSessao();
  if (!data?.visaoInicial) return <SemAcesso />;
  return <Navigate to={CAMINHO_VISAO[data.visaoInicial]} replace />;
}

/** The UI mirrors the API rules; the API enforces them regardless. */
function ExigeVisao({ visao, children }: { visao: Visao; children: ReactNode }) {
  const { data } = useSessao();
  return data?.visoes.includes(visao) ? children : <Navigate to="/" replace />;
}

function ExigePermissao({
  permissoes,
  children,
}: {
  permissoes: Permissao[];
  children: ReactNode;
}) {
  const { data } = useSessao();
  return data && tem(data, ...permissoes) ? children : <Navigate to="/" replace />;
}

/** Pages of the team only: a customer of the portal goes back to the start. */
function ExigeEquipe({ children }: { children: ReactNode }) {
  const { data } = useSessao();
  return data?.tipo === 'equipe' ? children : <Navigate to="/" replace />;
}

export const roteador = createBrowserRouter([
  {
    element: <TelaPublica />,
    children: [
      { path: '/entrar', element: <Entrar /> },
      { path: '/recuperar-senha', element: <RecuperarSenha /> },
      { path: '/redefinir-senha', element: <RedefinirSenha /> },
      { path: '/convite', element: <Convite /> },
      { path: '/emergencia', element: <Emergencia /> },
      { path: '/pc', element: <PcEntrar /> },
    ],
  },
  {
    element: <ProtegidaPc />,
    children: [
      { path: '/pc/novo', element: <PcNovoChamado /> },
      { path: '/pc/chamados', element: <PcChamados /> },
      { path: '/pc/chamados/:id', element: <PortalChamado /> },
    ],
  },
  {
    element: <Protegida />,
    children: [
      { path: '/', element: <Inicio /> },
      {
        path: '/fila',
        element: (
          <ExigeVisao visao="fila">
            <Fila />
          </ExigeVisao>
        ),
      },
      {
        path: '/painel',
        element: (
          <ExigeVisao visao="painel">
            <Painel />
          </ExigeVisao>
        ),
      },
      {
        path: '/meus-chamados',
        element: (
          <ExigeVisao visao="meus_chamados">
            <PortalInicio />
          </ExigeVisao>
        ),
      },
      {
        path: '/meus-chamados/todos',
        element: (
          <ExigeVisao visao="meus_chamados">
            <PortalChamados />
          </ExigeVisao>
        ),
      },
      {
        path: '/meus-chamados/novo',
        element: (
          <ExigeVisao visao="meus_chamados">
            <ExigePermissao permissoes={['abrir_chamados']}>
              <PortalNovoChamado />
            </ExigePermissao>
          </ExigeVisao>
        ),
      },
      {
        path: '/meus-chamados/busca',
        element: (
          <ExigeVisao visao="meus_chamados">
            <PortalBusca />
          </ExigeVisao>
        ),
      },
      {
        path: '/meus-chamados/:id',
        element: (
          <ExigeVisao visao="meus_chamados">
            <PortalChamado />
          </ExigeVisao>
        ),
      },
      {
        path: '/minhas-maquinas',
        element: (
          <ExigeVisao visao="meus_chamados">
            <PortalMaquinas />
          </ExigeVisao>
        ),
      },
      {
        path: '/minhas-maquinas/:id',
        element: (
          <ExigeVisao visao="meus_chamados">
            <PortalMaquina />
          </ExigeVisao>
        ),
      },
      {
        path: '/minha-empresa',
        element: (
          <ExigeVisao visao="meus_chamados">
            <PortalEmpresa />
          </ExigeVisao>
        ),
      },
      {
        path: '/minha-equipe',
        element: (
          <ExigeVisao visao="meus_chamados">
            <ExigePermissao permissoes={['gerenciar_equipe_cliente']}>
              <PortalEquipe />
            </ExigePermissao>
          </ExigeVisao>
        ),
      },
      {
        path: '/meus-dados',
        element: (
          <ExigeVisao visao="meus_chamados">
            <PortalMeusDados />
          </ExigeVisao>
        ),
      },
      {
        path: '/acessos',
        element: (
          <ExigeVisao visao="meus_chamados">
            <ExigePermissao permissoes={['gerenciar_equipe_cliente']}>
              <PortalAcessos />
            </ExigePermissao>
          </ExigeVisao>
        ),
      },
      {
        path: '/lgpd',
        element: (
          <ExigePermissao permissoes={['atender_solicitacoes_lgpd']}>
            <LgpdEquipe />
          </ExigePermissao>
        ),
      },
      {
        path: '/usuarios',
        element: (
          <ExigeVisao visao="usuarios">
            <Usuarios />
          </ExigeVisao>
        ),
      },
      {
        path: '/usuarios/:id',
        element: (
          <ExigeVisao visao="usuarios">
            <UsuarioDetalhe />
          </ExigeVisao>
        ),
      },
      {
        path: '/convites',
        element: (
          <ExigePermissao permissoes={['convidar_usuarios']}>
            <Convites />
          </ExigePermissao>
        ),
      },
      {
        path: '/clientes',
        element: (
          <ExigePermissao permissoes={['ver_clientes_carteira', 'ver_todos_clientes']}>
            <Clientes />
          </ExigePermissao>
        ),
      },
      {
        path: '/clientes/:id',
        element: (
          <ExigePermissao permissoes={['ver_clientes_carteira', 'ver_todos_clientes']}>
            <Cliente />
          </ExigePermissao>
        ),
      },
      {
        path: '/orcamentos/:id',
        element: (
          <ExigePermissao permissoes={['fazer_orcamentos']}>
            <OrcamentoPagina />
          </ExigePermissao>
        ),
      },
      {
        path: '/maquinas/:id',
        element: (
          <ExigePermissao permissoes={['ver_maquinas']}>
            <Maquina />
          </ExigePermissao>
        ),
      },
      {
        path: '/carteira',
        element: (
          <ExigePermissao permissoes={['gerenciar_carteira']}>
            <Carteira />
          </ExigePermissao>
        ),
      },
      {
        path: '/chamados/:id',
        element: (
          <ExigePermissao permissoes={['atender_chamados']}>
            <Chamado />
          </ExigePermissao>
        ),
      },
      {
        path: '/configuracoes/expediente',
        element: (
          <ExigePermissao permissoes={['gerenciar_expediente']}>
            <Expediente />
          </ExigePermissao>
        ),
      },
      {
        path: '/configuracoes/agente',
        element: (
          <ExigePermissao permissoes={['gerenciar_configuracoes']}>
            <AgenteVersoes />
          </ExigePermissao>
        ),
      },
      {
        path: '/configuracoes/bling',
        element: (
          <ExigePermissao permissoes={['gerenciar_configuracoes']}>
            <Bling />
          </ExigePermissao>
        ),
      },
      {
        path: '/artigos',
        element: (
          <ExigePermissao permissoes={['atender_chamados']}>
            <Artigos />
          </ExigePermissao>
        ),
      },
      {
        path: '/artigos/novo',
        element: (
          <ExigePermissao permissoes={['atender_chamados']}>
            <Artigo />
          </ExigePermissao>
        ),
      },
      {
        path: '/artigos/:id',
        element: (
          <ExigePermissao permissoes={['atender_chamados']}>
            <Artigo />
          </ExigePermissao>
        ),
      },
      {
        path: '/m/:token',
        element: <IrParaMaquinaDoQr />,
      },
      {
        path: '/ajuda/:id',
        element: (
          <ExigeVisao visao="meus_chamados">
            <PortalArtigo />
          </ExigeVisao>
        ),
      },
      {
        path: '/precos',
        element: (
          <ExigePermissao permissoes={['fazer_orcamentos']}>
            <Precos />
          </ExigePermissao>
        ),
      },
      {
        path: '/ajuda',
        element: (
          <ExigeEquipe>
            <Ajuda />
          </ExigeEquipe>
        ),
      },
      {
        path: '/lotes',
        element: (
          <ExigePermissao permissoes={['ver_maquinas']}>
            <Lotes />
          </ExigePermissao>
        ),
      },
      {
        path: '/problemas',
        element: (
          <ExigePermissao permissoes={['ver_maquinas']}>
            <PaginaDeProblemas />
          </ExigePermissao>
        ),
      },
      {
        path: '/frota',
        element: (
          <ExigePermissao permissoes={['ver_relatorios']}>
            <Frota />
          </ExigePermissao>
        ),
      },
      {
        path: '/relatorios',
        element: (
          <ExigePermissao permissoes={['ver_relatorios', 'atender_chamados']}>
            <Relatorios />
          </ExigePermissao>
        ),
      },
      {
        path: '/importar',
        element: (
          <ExigePermissao permissoes={['importar_cadastros']}>
            <Importar />
          </ExigePermissao>
        ),
      },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);
