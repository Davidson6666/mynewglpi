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
  // Stage 4 (docs/etapa-4.md)
  'gerenciar_equipe_cliente',
  'atender_solicitacoes_lgpd',
  // Stage 5, step 8 (docs/etapa-5.md "Passo 8")
  'executar_acoes_remotas',
  // Stage 6 (docs/etapa-6.md, D5): review and publish a knowledge base article for the customers to read.
  'publicar_artigos',
  // 2026-10-30: list and download the msinfo32 file (.nfo) of a machine. It carries processes, environment variables and user names.
  'baixar_nfo',
  // 2026-11-05: make and print the upgrade quote of machines (a technician only for the customers of the carteira, by RLS).
  'fazer_orcamentos',
  // 2026-11-07: the customer sheet. Edit it (a technician only for the customers of the carteira, by RLS); and see or save the passwords in it
  // (admin and manager only: the team list includes it by itself).
  'editar_ficha_cliente',
  'ver_senhas_da_ficha',
  // 2026-11-19: apply and undo the Windows tweaks on machines (admin and manager; a technician only reads their state).
  'aplicar_ajustes',
] as const;

export type Permissao = (typeof PERMISSOES)[number];

/**
 * Comes only from the customer-manager link (usuario_cliente.e_gestor_do_cliente), never from
 * a profile or an individual grant, and is scoped to that customer by the database.
 */
export const PERMISSAO_GESTOR_CLIENTE = 'gerenciar_equipe_cliente' satisfies Permissao;

/** Permissions that can never be granted through profiles or individual grants. */
export const PERMISSOES_SO_POR_VINCULO: readonly Permissao[] = [PERMISSAO_GESTOR_CLIENTE];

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
  'fazer_orcamentos',
  'editar_ficha_cliente',
];

// Every permission a team profile may hold (link-only permissions excluded).
const DA_EQUIPE: readonly Permissao[] = PERMISSOES.filter(
  (p) => !PERMISSOES_SO_POR_VINCULO.includes(p),
);

interface DefinicaoPerfil {
  nome: string;
  tipo: TipoUsuario;
  permissoes: readonly Permissao[];
}

// Profiles approved in docs/etapa-1.md and docs/etapa-2.md. Seeded into `perfis` and `perfil_permissoes`.
export const DEFINICAO_PERFIS: Record<Perfil, DefinicaoPerfil> = {
  admin: { nome: 'Admin', tipo: 'equipe', permissoes: DA_EQUIPE },
  gestor: {
    nome: 'Gestor',
    tipo: 'equipe',
    permissoes: DA_EQUIPE.filter(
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
 * Link-only permissions are ignored in profiles and grants; `gerenciar_equipe_cliente`
 * is added when the user is a customer manager (`eGestorCliente`).
 * Mirrored in SQL by `app_permissoes()`; both are tested against each other.
 */
export function permissoesEfetivas(
  perfis: readonly Perfil[],
  individuais: readonly PermissaoIndividual[] = [],
  eGestorCliente = false,
): Permissao[] {
  const resultado = new Set<Permissao>();
  for (const perfil of perfis) {
    for (const p of DEFINICAO_PERFIS[perfil].permissoes) resultado.add(p);
  }
  for (const i of individuais) if (i.concedida) resultado.add(i.permissao);
  for (const i of individuais) if (!i.concedida) resultado.delete(i.permissao);
  for (const p of PERMISSOES_SO_POR_VINCULO) resultado.delete(p);
  if (eGestorCliente) resultado.add(PERMISSAO_GESTOR_CLIENTE);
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
  gerenciar_equipe_cliente: 'Gerenciar a equipe do próprio cliente (gestor do cliente)',
  atender_solicitacoes_lgpd: 'Atender solicitações de cópia e exclusão de dados',
  executar_acoes_remotas: 'Executar ações remotas nas máquinas (impressora, rede, reiniciar)',
  publicar_artigos: 'Revisar e publicar artigos da base de conhecimento para os clientes',
  baixar_nfo: 'Listar e baixar o arquivo msinfo32 (.nfo) de uma máquina',
  fazer_orcamentos: 'Fazer e imprimir orçamentos de melhoria das máquinas',
  editar_ficha_cliente: 'Editar, exportar e importar a ficha do cliente',
  ver_senhas_da_ficha: 'Ver e guardar as senhas da ficha do cliente',
  aplicar_ajustes: 'Aplicar e desfazer ajustes do Windows nas máquinas',
};
