-- INSERT ... RETURNING must pass the SELECT policy for the new row. app_clientes_visiveis()
-- and app_unidades_visiveis() read clientes/unidades with the statement snapshot, which does
-- not include the row being inserted, so creating a customer or a unit was rejected.
-- The team branch now checks permissions/customer directly, without reading the new row.

DROP POLICY clientes_ler ON clientes;
CREATE POLICY clientes_ler ON clientes FOR SELECT
  USING (
    (app_eh_equipe() AND app_tem_permissao('ver_todos_clientes'))
    OR id IN (SELECT app_clientes_visiveis())
  );

DROP POLICY unidades_ler ON unidades;
CREATE POLICY unidades_ler ON unidades FOR SELECT
  USING (
    (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()))
    OR (app_usuario_tipo() = 'cliente' AND id IN (SELECT app_unidades_visiveis()))
  );
