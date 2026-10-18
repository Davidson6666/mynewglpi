-- A new ticket opened by "O problema continua" after 7 days belongs to who clicked (the
-- database requires the requester to be the user). The ORIGINAL requester, of the whole
-- chain of continuations, must follow it too (David, 2026-10-18), besides the customer manager.
-- Same unit rule as before: the unit must be released to the user.

-- Requesters of a ticket and of every ticket it continues (up to 20 levels).
CREATE FUNCTION app_solicitantes_da_cadeia(p_origem uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH RECURSIVE cadeia(solicitante_id, origem_id, nivel) AS (
    SELECT c.solicitante_id, c.chamado_origem_id, 1 FROM chamados c WHERE c.id = p_origem
    UNION ALL
    SELECT c.solicitante_id, c.chamado_origem_id, cadeia.nivel + 1
    FROM chamados c JOIN cadeia ON c.id = cadeia.origem_id
    WHERE cadeia.nivel < 20
  )
  SELECT solicitante_id FROM cadeia WHERE solicitante_id IS NOT NULL
$$;

CREATE FUNCTION app_chamado_visivel_cliente(
  p_cliente uuid, p_unidade uuid, p_solicitante uuid, p_origem uuid
) RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT coalesce(
    app_eh_cliente()
    AND app_tem_permissao('ver_chamados')
    AND p_cliente IN (SELECT app_clientes_visiveis())
    AND (
      (
        p_unidade IN (SELECT app_unidades_visiveis())
        AND (
          p_solicitante = app_usuario_id()
          OR p_cliente IN (SELECT app_clientes_gestor())
          OR app_usuario_id() IN (SELECT app_solicitantes_da_cadeia(p_origem))
        )
      )
      OR (
        p_unidade IS NULL
        AND (
          p_solicitante = app_usuario_id()
          OR app_usuario_id() IN (SELECT app_solicitantes_da_cadeia(p_origem))
        )
      )
    ),
    false
  )
$$;

CREATE OR REPLACE FUNCTION app_chamado_id_visivel_cliente(p_chamado uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT coalesce(
    (SELECT app_chamado_visivel_cliente(c.cliente_id, c.unidade_id, c.solicitante_id, c.chamado_origem_id)
     FROM chamados c WHERE c.id = p_chamado),
    false
  )
$$;

DROP POLICY chamados_ler ON chamados;
CREATE POLICY chamados_ler ON chamados FOR SELECT
  USING (
    (app_eh_equipe() AND (cliente_id IN (SELECT app_clientes_visiveis()) OR id IN (SELECT app_chamados_atendidos())))
    OR app_chamado_visivel_cliente(cliente_id, unidade_id, solicitante_id, chamado_origem_id)
  );

DROP POLICY chamados_cliente_confirmar ON chamados;
CREATE POLICY chamados_cliente_confirmar ON chamados FOR UPDATE
  USING (app_chamado_visivel_cliente(cliente_id, unidade_id, solicitante_id, chamado_origem_id))
  WITH CHECK (app_chamado_visivel_cliente(cliente_id, unidade_id, solicitante_id, chamado_origem_id));

DROP FUNCTION app_chamado_visivel_cliente(uuid, uuid, uuid);

REVOKE ALL ON FUNCTION app_solicitantes_da_cadeia(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app_solicitantes_da_cadeia(uuid),
  app_chamado_visivel_cliente(uuid, uuid, uuid, uuid)
TO glpi_app;
