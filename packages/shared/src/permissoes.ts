// Fixed permission list. The database `permissoes` table is seeded from this list;
// never add a permission directly in the database.
export const PERMISSOES = [
  'ver_chamados',
  'atender_chamados',
  'abrir_chamados',
  'ver_clientes_carteira',
  'ver_todos_clientes',
  'ver_maquinas',
  'conectar_remoto',
  'ver_sessoes_remotas',
  'ver_sessoes_remotas_todas',
  'ver_relatorios',
  'gerenciar_usuarios',
  'convidar_usuarios',
  'gerenciar_configuracoes',
  'ver_auditoria',
  // Stage 2 (docs/etapa-2.md)
  'cadastrar_clientes',
  'editar_maquinas',
  'cadastrar_maquinas',
  'importar_cadastros',
  'gerenciar_carteira',
  // Stage 3 (docs/etapa-3.md)
  'gerenciar_expediente',
  'atribuir_chamados',
] as const;

export type Permissao = (typeof PERMISSOES)[number];

export const TIPOS_USUARIO = ['equipe', 'cliente'] as const;
export type TipoUsuario = (typeof TIPOS_USUARIO)[number];

export const PERFIS = ['admin', 'gestor', 'tecnico', 'tecnico_amplo', 'cliente'] as const;
export type Perfil = (typeof PERFIS)[number];

const TECNICO: readonly Permissao[] = [
  'ver_chamados',
  'atender_chamados',
  'abrir_chamados',
  'ver_clientes_carteira',
  'ver_maquinas',
  'conectar_remoto',
  'ver_sessoes_remotas',
  // Operational machine fields only; the database trigger enforces the column list.
  'editar_maquinas',
];

interface DefinicaoPerfil {
  nome: string;
  tipo: TipoUsuario;
  permissoes: readonly Permissao[];
}

// Profiles approved in docs/etapa-1.md and docs/etapa-2.md. Seeded into `perfis` and `perfil_permissoes`.
export const DEFINICAO_PERFIS: Record<Perfil, DefinicaoPerfil> = {
  admin: { nome: 'Admin', tipo: 'equipe', permissoes: PERMISSOES },
  gestor: {
    nome: 'Gestor',
    tipo: 'equipe',
    permissoes: PERMISSOES.filter(
      (p) => p !== 'gerenciar_usuarios' && p !== 'gerenciar_configuracoes',
    ),
  },
  tecnico: { nome: 'Técnico', tipo: 'equipe', permissoes: TECNICO },
  tecnico_amplo: {
    nome: 'Técnico com acesso amplo',
    tipo: 'equipe',
    permissoes: [...TECNICO, 'ver_todos_clientes'],
  },
  cliente: {
    nome: 'Cliente',
    tipo: 'cliente',
    permissoes: ['abrir_chamados', 'ver_chamados', 'ver_maquinas'],
  },
};

export interface PermissaoIndividual {
  permissao: Permissao;
  concedida: boolean;
}

/**
 * Effective permissions = union of profile permissions, plus individual grants,
 * minus individual revocations. A revocation (concedida = false) always wins.
 * Mirrored in SQL by `app_permissoes()`; both are tested against each other.
 */
export function permissoesEfetivas(
  perfis: readonly Perfil[],
  individuais: readonly PermissaoIndividual[] = [],
): Permissao[] {
  const resultado = new Set<Permissao>();
  for (const perfil of perfis) {
    for (const p of DEFINICAO_PERFIS[perfil].permissoes) resultado.add(p);
  }
  for (const i of individuais) if (i.concedida) resultado.add(i.permissao);
  for (const i of individuais) if (!i.concedida) resultado.delete(i.permissao);
  return PERMISSOES.filter((p) => resultado.has(p));
}

/** True when every permission of `alvo` is held by `concedente` (used to block privilege escalation). */
export function contemTodas(concedente: readonly Permissao[], alvo: readonly Permissao[]): boolean {
  const set = new Set(concedente);
  return alvo.every((p) => set.has(p));
}

// User-facing labels (pt-BR) for the admin screens.
export const ROTULO_PERMISSAO: Record<Permissao, string> = {
  ver_chamados: 'Ver chamados',
  atender_chamados: 'Atender chamados',
  abrir_chamados: 'Abrir chamados',
  ver_clientes_carteira: 'Ver clientes da carteira',
  ver_todos_clientes: 'Ver todos os clientes',
  ver_maquinas: 'Ver máquinas',
  conectar_remoto: 'Conectar remotamente',
  ver_sessoes_remotas: 'Ver as próprias sessões remotas',
  ver_sessoes_remotas_todas: 'Ver todas as sessões remotas',
  ver_relatorios: 'Ver relatórios',
  gerenciar_usuarios: 'Gerenciar usuários',
  convidar_usuarios: 'Convidar usuários',
  gerenciar_configuracoes: 'Gerenciar configurações',
  ver_auditoria: 'Ver auditoria',
  cadastrar_clientes: 'Cadastrar clientes, unidades, setores e contratos',
  editar_maquinas: 'Editar dados operacionais de máquinas',
  cadastrar_maquinas: 'Cadastrar, editar e desativar máquinas',
  importar_cadastros: 'Importar planilhas',
  gerenciar_carteira: 'Gerenciar carteira e unidades de usuários de cliente',
  gerenciar_expediente: 'Gerenciar horários, feriados e prazos de SLA',
  atribuir_chamados: 'Atribuir chamados a outros técnicos',
};
