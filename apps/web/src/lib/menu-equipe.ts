import type { Permissao } from '@glpi/shared';

/** One link of the bar of menus of the team. An empty `permissoes` list means the whole team sees it. */
export interface ItemDoMenu {
  para: string;
  rotulo: string;
  permissoes: Permissao[];
}

/**
 * The bar of menus of the team (the views Fila, Painel and Usuários and the menu of the account come from elsewhere). It is a constant
 * so the Help page can be checked against it: a test fails when an item here has no section in `ajuda/conteudo.ts`.
 */
export const MENU_EQUIPE: ItemDoMenu[] = [
  { para: '/clientes', rotulo: 'Clientes', permissoes: ['ver_clientes_carteira', 'ver_todos_clientes'] },
  { para: '/carteira', rotulo: 'Carteira', permissoes: ['gerenciar_carteira'] },
  { para: '/artigos', rotulo: 'Artigos', permissoes: ['atender_chamados'] },
  { para: '/relatorios', rotulo: 'Relatórios', permissoes: ['ver_relatorios', 'atender_chamados'] },
  { para: '/frota', rotulo: 'Frota', permissoes: ['ver_relatorios'] },
  { para: '/precos', rotulo: 'Preços', permissoes: ['fazer_orcamentos'] },
  { para: '/problemas', rotulo: 'Problemas', permissoes: ['ver_maquinas'] },
  { para: '/lotes', rotulo: 'Lotes', permissoes: ['ver_maquinas'] },
  { para: '/importar', rotulo: 'Importar', permissoes: ['importar_cadastros'] },
  { para: '/lgpd', rotulo: 'Solicitações LGPD', permissoes: ['atender_solicitacoes_lgpd'] },
  { para: '/ajuda', rotulo: 'Ajuda', permissoes: [] },
];
