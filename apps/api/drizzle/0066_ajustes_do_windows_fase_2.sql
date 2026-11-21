-- ==========================================================================================
-- Windows tweaks, phase 2 (David, 2026-11-21; docs/superpowers/plans/2026-11-21-ajustes-do-windows-fase-2.md).
-- Nineteen more tweaks of the fixed catalog: more machine-wide ones and the toggles of each user profile (the agent writes them in the
-- profiles that are loaded). Only rows of the catalog table: the actions, the state table and the functions are the ones of 0065, which
-- check the id against this table. The same ids, in the same order, as packages/shared/src/ajustes.ts and
-- apps/agente/internal/ajustes/catalogo.go (tests keep them equal). No history table changes.
-- ==========================================================================================

INSERT INTO ajustes_catalogo (id, classe, reinicia) VALUES
  ('telemetria_desligar', 'essencial', false),
  ('widgets_remover', 'essencial', false),
  ('bsod_detalhado', 'essencial', false),
  ('logon_detalhado', 'essencial', false),
  ('logon_desfoque', 'essencial', false),
  ('tela_bloqueio_pular', 'essencial', false),
  ('caminhos_longos', 'essencial', false),
  ('apps_segundo_plano_desligar', 'avancado', false),
  ('tema_escuro', 'essencial', false),
  ('extensoes_mostrar', 'essencial', false),
  ('ocultos_mostrar', 'essencial', false),
  ('barra_alinhamento', 'essencial', false),
  ('barra_busca', 'essencial', false),
  ('barra_exibicao_tarefas', 'essencial', false),
  ('bing_busca', 'essencial', false),
  ('encerrar_tarefa_barra', 'essencial', false),
  ('teclas_aderencia', 'essencial', false),
  ('mouse_aceleracao', 'essencial', false),
  ('barras_rolagem', 'essencial', false);
