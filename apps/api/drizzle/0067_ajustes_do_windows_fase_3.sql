-- ==========================================================================================
-- Windows tweaks, phase 3 part 1 (David, 2026-11-21; docs/superpowers/plans/2026-11-21-ajustes-do-windows-fase-3.md).
-- Seven more tweaks of the fixed catalog, all of the "avancado" class, that only write the registry (policies of Windows, Edge and Brave
-- and per-profile switches). Only rows of the catalog table: the actions, the state table and the functions are the ones of 0065, which
-- check the id against this table. The same ids, in the same order, as packages/shared/src/ajustes.ts and
-- apps/agente/internal/ajustes/catalogo.go (tests keep them equal). No history table changes.
-- ==========================================================================================

INSERT INTO ajustes_catalogo (id, classe, reinicia) VALUES
  ('ia_do_windows_remover', 'avancado', false),
  ('edge_limpar', 'avancado', false),
  ('brave_limpar', 'avancado', false),
  ('notificacoes_desligar', 'avancado', false),
  ('storage_sense_desligar', 'avancado', false),
  ('inicio_galeria_remover', 'avancado', false),
  ('relogio_utc', 'avancado', true);
