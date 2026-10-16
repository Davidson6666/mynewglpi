-- A technician always sees their own sessions. Also needed for INSERT ... RETURNING:
-- app_chamados_atendidos() reads with the statement snapshot, which does not include the
-- session being inserted.
DROP POLICY sessoes_remotas_ler ON sessoes_remotas;
CREATE POLICY sessoes_remotas_ler ON sessoes_remotas FOR SELECT
  USING (
    app_eh_equipe()
    AND chamado_id IN (SELECT id FROM chamados)
    AND (
      tecnico_id = app_usuario_id()
      OR app_tem_permissao('ver_sessoes_remotas_todas')
      OR (app_tem_permissao('ver_sessoes_remotas') AND chamado_id IN (SELECT app_chamados_atendidos()))
    )
  );
