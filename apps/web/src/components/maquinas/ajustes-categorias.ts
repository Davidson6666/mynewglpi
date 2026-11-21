import type { IdDeAjuste } from '@glpi/shared';

// The columns of the tweaks screen, in the layout of the reference tool (docs/superpowers/specs/2026-11-21-tela-de-ajustes-como-o-christitus.md).
// Every tweak of the catalog is in exactly one column (a test keeps that); the advanced class is in the advanced column.

export interface Categoria {
  titulo: string;
  /** What the column is, in plain words. */
  nota?: string;
  ids: IdDeAjuste[];
  /** An advanced column (class "avancado"). */
  avancada?: true;
  /** The column of what has NO way back (packages and OneDrive are removed): the screen warns and blocks the undo. */
  semDesfazer?: true;
  /** The preferences of each person (they change the profiles that are signed in). */
  preferencias?: true;
}

export const CATEGORIAS: Categoria[] = [
  {
    titulo: 'Essential Tweaks',
    ids: [
      'atividades_desligar',
      'sugestoes_loja_reduzir',
      'localizacao_desligar',
      'hibernacao_desligar',
      'entrega_p2p_desligar',
      'metadados_dispositivo_rede_bloquear',
      'wpbt_desligar',
      'indexacao_desligar',
      'telemetria_desligar',
      'widgets_remover',
      'bsod_detalhado',
      'logon_detalhado',
      'logon_desfoque',
      'tela_bloqueio_pular',
      'caminhos_longos',
    ],
  },
  {
    titulo: 'Advanced Tweaks — CAUTION',
    nota: 'Mudam o jeito de o Windows funcionar. Peça só quando souber o motivo.',
    ids: [
      'apps_segundo_plano_desligar',
      'ia_do_windows_remover',
      'edge_limpar',
      'brave_limpar',
      'notificacoes_desligar',
      'storage_sense_desligar',
      'inicio_galeria_remover',
      'relogio_utc',
      'armazenamento_reservado_desligar',
      'backup_registro_diario_ativar',
    ],
    avancada: true,
  },
  {
    titulo: 'Remove Apps — NO UNDO',
    nota: 'Removem programas do Windows de todas as contas. Não há desfazer por aqui: para voltar, é preciso reinstalar.',
    ids: [
      'onedrive_remover',
      'apps_noticias_clima_remover',
      'apps_ajuda_dicas_remover',
      'apps_office_hub_remover',
      'apps_solitario_remover',
      'apps_pessoas_remover',
      'apps_power_automate_remover',
      'apps_tarefas_remover',
      'apps_alarmes_gravador_remover',
      'apps_feedback_remover',
      'apps_mapas_remover',
      'apps_seu_telefone_remover',
      'apps_groove_filmes_remover',
      'apps_teams_remover',
      'apps_clipchamp_remover',
      'apps_skype_remover',
      'apps_xbox_remover',
    ],
    avancada: true,
    semDesfazer: true,
  },
  {
    titulo: 'Windows Features',
    nota: 'Recursos opcionais do Windows. Pedem reiniciar o computador (nada reinicia sozinho).',
    ids: ['dotnet_ativar', 'hyperv_ativar', 'midia_antiga_ativar', 'nfs_ativar', 'wsl_ativar', 'sandbox_ativar'],
    avancada: true,
  },
  {
    titulo: 'Performance Plans',
    nota: 'Plano de energia. Só em computador de mesa: o computador recusa em notebook.',
    ids: ['energia_desempenho_maximo'],
    avancada: true,
  },
  {
    titulo: 'Customize Preferences',
    nota: 'Preferências de cada pessoa. Valem para quem está com a sessão aberta no computador agora.',
    ids: [
      'tema_escuro',
      'extensoes_mostrar',
      'ocultos_mostrar',
      'barra_alinhamento',
      'barra_busca',
      'barra_exibicao_tarefas',
      'bing_busca',
      'encerrar_tarefa_barra',
      'teclas_aderencia',
      'mouse_aceleracao',
      'barras_rolagem',
    ],
    preferencias: true,
  },
];
