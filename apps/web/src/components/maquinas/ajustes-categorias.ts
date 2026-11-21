import type { IdDeAjuste } from '@glpi/shared';

// The columns of the tweaks screen, in the layout of the reference tool (docs/superpowers/specs/2026-11-21-tela-de-ajustes-como-o-christitus.md).
// Every tweak of the catalog is in exactly one column (a test keeps that); the advanced class is in the advanced column.

export interface Categoria {
  titulo: string;
  /** What the column is, in plain words. */
  nota?: string;
  ids: IdDeAjuste[];
  /** The advanced column (class "avancado"). */
  avancada?: true;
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
    ],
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
