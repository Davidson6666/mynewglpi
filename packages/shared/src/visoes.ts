import type { Permissao, TipoUsuario } from './permissoes.js';

// Home views. The order defines precedence for the initial view.
export const VISOES = ['usuarios', 'painel', 'fila', 'meus_chamados'] as const;
export type Visao = (typeof VISOES)[number];

export const ROTULO_VISAO: Record<Visao, string> = {
  usuarios: 'Usuários',
  painel: 'Painel',
  fila: 'Fila',
  meus_chamados: 'Meus chamados',
};

export function visoesDisponiveis(tipo: TipoUsuario, permissoes: readonly Permissao[]): Visao[] {
  if (tipo === 'cliente') return ['meus_chamados'];
  const tem = new Set(permissoes);
  const visoes: Visao[] = [];
  if (tem.has('gerenciar_usuarios')) visoes.push('usuarios');
  if (tem.has('ver_relatorios')) visoes.push('painel');
  if (tem.has('atender_chamados')) visoes.push('fila');
  return visoes;
}

/** First available view, or null when the user has nothing to see yet. */
export function visaoInicial(tipo: TipoUsuario, permissoes: readonly Permissao[]): Visao | null {
  return visoesDisponiveis(tipo, permissoes)[0] ?? null;
}
