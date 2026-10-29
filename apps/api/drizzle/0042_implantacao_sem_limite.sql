-- Deployment codes: the cap on how many machines one code may install goes from 200 to 100000 (David, 2026-10-29: the hospital
-- wants no practical limit; the code keeps its validity in days and can be revoked at any time). Everything else stays the same.
ALTER TABLE "codigos_implantacao" DROP CONSTRAINT "codigos_implantacao_limite";--> statement-breakpoint
ALTER TABLE "codigos_implantacao" ADD CONSTRAINT "codigos_implantacao_limite" CHECK ("codigos_implantacao"."limite" between 1 and 100000 and "codigos_implantacao"."usadas" between 0 and "codigos_implantacao"."limite");--> statement-breakpoint
CREATE OR REPLACE FUNCTION implantacao_gerar_codigo(p_cliente uuid, p_unidade uuid, p_codigo_hash text, p_dias integer, p_limite integer)
RETURNS TABLE (o_expira_em timestamptz, o_unidade_nome text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_un unidades;
  v_expira timestamptz;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('cadastrar_maquinas') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM clientes WHERE id = p_cliente AND ativo AND id IN (SELECT app_clientes_visiveis())) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_dias NOT BETWEEN 1 AND 30 OR p_limite NOT BETWEEN 1 AND 100000 THEN
    RAISE EXCEPTION 'implantacao_dados_invalidos' USING ERRCODE = '22023';
  END IF;
  IF p_unidade IS NULL THEN
    SELECT * INTO v_un FROM unidades WHERE cliente_id = p_cliente AND ativo ORDER BY nome, id LIMIT 1;
    IF NOT FOUND THEN
      INSERT INTO unidades (cliente_id, nome) VALUES (p_cliente, 'Principal') RETURNING * INTO v_un;
      INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
      VALUES (app_usuario_id(), 'unidade_criada', 'unidades', v_un.id, p_cliente);
    END IF;
  ELSE
    SELECT * INTO v_un FROM unidades WHERE id = p_unidade AND cliente_id = p_cliente AND ativo;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'unidade_inexistente' USING ERRCODE = '22023';
    END IF;
  END IF;
  v_expira := now() + make_interval(days => p_dias);
  INSERT INTO codigos_implantacao (cliente_id, unidade_id, codigo_hash, gerado_por_id, expira_em, limite)
  VALUES (p_cliente, v_un.id, p_codigo_hash, app_usuario_id(), v_expira, p_limite);
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'implantacao_codigo_gerado', 'clientes', p_cliente, p_cliente);
  RETURN QUERY SELECT v_expira, v_un.nome;
END
$$;
