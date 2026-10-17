-- Step 6 (customer manager manages the own team, docs/etapa-4.md).

-- 1. A denied attempt on an existing user is audited as acesso_negado (same 404 for the caller).
CREATE OR REPLACE FUNCTION app_registro_existe(p_tabela text, p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN CASE p_tabela
    WHEN 'clientes' THEN EXISTS (SELECT 1 FROM clientes WHERE id = p_id)
    WHEN 'maquinas' THEN EXISTS (SELECT 1 FROM maquinas WHERE id = p_id)
    WHEN 'chamados' THEN EXISTS (SELECT 1 FROM chamados WHERE id = p_id)
    WHEN 'chamado_anexos' THEN EXISTS (SELECT 1 FROM chamado_anexos WHERE id = p_id)
    WHEN 'usuarios' THEN EXISTS (SELECT 1 FROM usuarios WHERE id = p_id)
    ELSE false
  END;
END
$$;

-- 2. The manager deactivates a colleague only when the account belongs to the manager's
-- customers ONLY. An account linked to another customer too (deactivation is global) is
-- refused, so one customer's manager can never cut another customer's access.
CREATE OR REPLACE FUNCTION gestor_desativar_usuario(p_usuario uuid, p_ip inet) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_cliente uuid;
BEGIN
  IF p_usuario = app_usuario_id() THEN
    RETURN false;
  END IF;
  SELECT uc.cliente_id INTO v_cliente
  FROM usuario_cliente uc
  JOIN usuarios u ON u.id = uc.usuario_id
  WHERE uc.usuario_id = p_usuario
    AND u.tipo = 'cliente'
    AND NOT uc.e_gestor_do_cliente
    AND uc.cliente_id IN (SELECT app_clientes_gestor())
    AND app_tem_permissao('gerenciar_equipe_cliente')
    AND NOT EXISTS (
      SELECT 1 FROM usuario_cliente outro
      WHERE outro.usuario_id = p_usuario
        AND outro.cliente_id NOT IN (SELECT app_clientes_gestor())
    )
    AND NOT EXISTS (
      SELECT 1 FROM usuario_cliente outro
      WHERE outro.usuario_id = p_usuario AND outro.e_gestor_do_cliente
    )
  LIMIT 1;
  IF v_cliente IS NULL THEN
    RETURN false;
  END IF;

  UPDATE usuarios SET ativo = false WHERE id = p_usuario;
  UPDATE sessoes_login SET revogada_em = now() WHERE usuario_id = p_usuario AND revogada_em IS NULL;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, ip)
  VALUES (app_usuario_id(), 'usuario_desativado', 'usuarios', p_usuario, v_cliente, p_ip);
  RETURN true;
END
$$;
