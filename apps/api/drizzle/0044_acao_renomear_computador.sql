ALTER TABLE "acoes_remotas" ADD COLUMN "nome_novo" text;--> statement-breakpoint
ALTER TABLE "acoes_remotas" ADD COLUMN "reiniciar_depois" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "acoes_remotas" ADD COLUMN "atualizar_nome_sistema" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "acoes_remotas" ADD CONSTRAINT "acoes_remotas_nome_novo" CHECK ("acoes_remotas"."nome_novo" is null or "acoes_remotas"."nome_novo" ~ '^(?=.{1,15}$)(?!\d+$)[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?$');--> statement-breakpoint
ALTER TABLE "acoes_remotas" ADD CONSTRAINT "acoes_remotas_parametros" CHECK (("acoes_remotas"."acao" = 'renomear_computador' and "acoes_remotas"."nome_novo" is not null) or ("acoes_remotas"."acao" <> 'renomear_computador' and "acoes_remotas"."nome_novo" is null and not "acoes_remotas"."reiniciar_depois" and not "acoes_remotas"."atualizar_nome_sistema"));--> statement-breakpoint
-- ==========================================================================================
-- Renaming the computer (David, 2026-10-30): the action `renomear_computador`. The ONE action that carries a text from the server, so the
-- text is checked three times: by the API schema, by the request function below, and by the constraint above (acoes_remotas_nome_novo).
-- The new columns only add information to the request; every older row keeps its meaning (a false and two nulls). The application role
-- still cannot write the table: the functions below do. The name of the machine in this system changes only here, inside the function
-- that receives the agent's result, and only when Windows confirmed the rename AND the technician ticked the option.
-- ==========================================================================================

ALTER TABLE acoes_remotas DROP CONSTRAINT acoes_remotas_acao_valida;--> statement-breakpoint
ALTER TABLE acoes_remotas ADD CONSTRAINT acoes_remotas_acao_valida CHECK (acao IN
  ('impressora_reiniciar', 'impressora_limpar_fila', 'rede_limpar_dns', 'rede_renovar_ip', 'limpar_temporarios', 'reiniciar', 'gerar_nfo',
   'renomear_computador'));--> statement-breakpoint
GRANT SELECT (nome_novo, reiniciar_depois, atualizar_nome_sistema) ON acoes_remotas TO glpi_app;--> statement-breakpoint

-- The request function with the three new arguments (the old one with three arguments is dropped so a call can never be ambiguous).
DROP FUNCTION acao_remota_pedir(uuid, text, integer);--> statement-breakpoint
CREATE FUNCTION acao_remota_pedir(
  p_maquina uuid, p_acao text, p_prazo integer,
  p_nome_novo text DEFAULT NULL, p_reiniciar_depois boolean DEFAULT false, p_atualizar_nome boolean DEFAULT false
) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  m maquinas;
  c clientes;
  v_id uuid;
  v_prazo integer;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('executar_acoes_remotas') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM maquinas WHERE id = p_maquina AND cliente_id IN (SELECT app_clientes_visiveis()) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_acao NOT IN ('impressora_reiniciar', 'impressora_limpar_fila', 'rede_limpar_dns', 'rede_renovar_ip', 'limpar_temporarios', 'reiniciar', 'gerar_nfo',
                    'renomear_computador') THEN
    RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
  END IF;
  IF p_acao = 'reiniciar' THEN
    v_prazo := coalesce(p_prazo, 300);
    IF v_prazo NOT BETWEEN 60 AND 1800 THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF p_acao = 'renomear_computador' THEN
    IF p_nome_novo IS NULL OR p_nome_novo !~ '^(?=.{1,15}$)(?!\d+$)[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?$' THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
    IF coalesce(p_reiniciar_depois, false) THEN
      v_prazo := coalesce(p_prazo, 300);
      IF v_prazo NOT BETWEEN 60 AND 1800 THEN
        RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
      END IF;
    END IF;
  ELSIF p_nome_novo IS NOT NULL OR coalesce(p_reiniciar_depois, false) OR coalesce(p_atualizar_nome, false) THEN
    RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO c FROM clientes WHERE id = m.cliente_id;
  IF NOT c.acoes_remotas_ativas THEN
    RAISE EXCEPTION 'acoes_desligadas';
  END IF;
  IF NOT m.ativo OR m.pendente_aprovacao THEN
    RAISE EXCEPTION 'maquina_indisponivel';
  END IF;
  IF m.status_agente <> 'com_agente' OR m.ultimo_contato_em IS NULL OR m.ultimo_contato_em < now() - interval '15 minutes'
     OR NOT EXISTS (SELECT 1 FROM agentes WHERE maquina_id = m.id AND revogado_em IS NULL) THEN
    RAISE EXCEPTION 'maquina_offline';
  END IF;
  IF EXISTS (SELECT 1 FROM acoes_remotas WHERE maquina_id = m.id AND concluida_em IS NULL AND pedida_em > now() - interval '15 minutes'
             AND (entregue_em IS NOT NULL OR expira_em > now())) THEN
    RAISE EXCEPTION 'acao_em_andamento';
  END IF;
  IF (SELECT count(*) FROM acoes_remotas WHERE maquina_id = m.id AND pedida_em > now() - interval '1 hour') >= 20 THEN
    RAISE EXCEPTION 'muitas_acoes';
  END IF;
  INSERT INTO acoes_remotas (cliente_id, maquina_id, acao, prazo_segundos, pedida_por_id, expira_em,
                             nome_novo, reiniciar_depois, atualizar_nome_sistema)
  VALUES (m.cliente_id, m.id, p_acao, v_prazo, app_usuario_id(), now() + interval '10 minutes',
          CASE WHEN p_acao = 'renomear_computador' THEN p_nome_novo END,
          p_acao = 'renomear_computador' AND coalesce(p_reiniciar_depois, false),
          p_acao = 'renomear_computador' AND coalesce(p_atualizar_nome, false))
  RETURNING id INTO v_id;
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
  VALUES (m.id, m.cliente_id, app_usuario_id(), 'acao_remota_pedida',
          jsonb_strip_nulls(jsonb_build_object('acao', p_acao, 'id', v_id,
            'nomeNovo', CASE WHEN p_acao = 'renomear_computador' THEN p_nome_novo END)));
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'acao_remota_pedida', 'maquinas', m.id, m.cliente_id);
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION acao_remota_pedir(uuid, text, integer, text, boolean, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION acao_remota_pedir(uuid, text, integer, text, boolean, boolean) TO glpi_app;--> statement-breakpoint

-- What the agent receives: the same as before plus, only for this action, the new name and whether to restart afterwards.
CREATE OR REPLACE FUNCTION agente_acoes_pendentes(p_token_hash text, p_impressao text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
  v acoes_remotas;
BEGIN
  IF a.id IS NULL THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM clientes WHERE id = a.cliente_id AND acoes_remotas_ativas) THEN
    RETURN jsonb_build_object('ativas', false, 'acoes', '[]'::jsonb);
  END IF;
  SELECT * INTO v FROM acoes_remotas
  WHERE maquina_id = a.maquina_id AND entregue_em IS NULL AND concluida_em IS NULL AND expira_em > now()
  ORDER BY pedida_em LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ativas', true, 'acoes', '[]'::jsonb);
  END IF;
  UPDATE acoes_remotas SET entregue_em = now() WHERE id = v.id;
  RETURN jsonb_build_object('ativas', true, 'acoes',
    jsonb_build_array(jsonb_build_object('id', v.id, 'acao', v.acao, 'prazoSegundos', v.prazo_segundos)
      || jsonb_strip_nulls(jsonb_build_object('nomeNovo', v.nome_novo,
           'reiniciarDepois', CASE WHEN v.acao = 'renomear_computador' THEN v.reiniciar_depois END))));
END
$$;--> statement-breakpoint

-- What the agent reports. For a rename that Windows confirmed, and only when the technician asked for it, the name of the machine in this
-- system is changed too (the trigger of the machine writes the change to its history). Everything else is as it was.
CREATE OR REPLACE FUNCTION agente_acao_resultado(
  p_token_hash text, p_impressao text, p_id uuid, p_resultado text, p_codigo text, p_numeros jsonb
) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
  v acoes_remotas;
BEGIN
  IF a.id IS NULL THEN
    RETURN 'nao_autorizado';
  END IF;
  SELECT * INTO v FROM acoes_remotas WHERE id = p_id AND maquina_id = a.maquina_id AND entregue_em IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'nao_encontrada';
  END IF;
  IF v.concluida_em IS NOT NULL THEN
    RETURN 'repetida';
  END IF;
  IF p_resultado NOT IN ('concluida', 'falhou', 'recusada') OR p_codigo !~ '^[a-z_]{1,30}$'
     OR (p_numeros IS NOT NULL AND jsonb_typeof(p_numeros) <> 'object') THEN
    RAISE EXCEPTION 'resultado_invalido' USING ERRCODE = '22023';
  END IF;
  UPDATE acoes_remotas SET concluida_em = now(), resultado = p_resultado, codigo_resultado = p_codigo, numeros = p_numeros WHERE id = v.id;
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
  VALUES (v.maquina_id, v.cliente_id, NULL, 'acao_remota_concluida',
    jsonb_build_object('acao', v.acao, 'id', v.id, 'resultado', p_resultado, 'codigo', p_codigo, 'numeros', coalesce(p_numeros, '{}'::jsonb)));
  IF v.acao = 'renomear_computador' AND p_resultado = 'concluida'
     AND p_codigo IN ('renomeado', 'renomeado_sem_reinicio')
     AND v.atualizar_nome_sistema AND v.nome_novo IS NOT NULL THEN
    UPDATE maquinas SET nome = v.nome_novo WHERE id = v.maquina_id AND cliente_id = v.cliente_id;
  END IF;
  RETURN 'ok';
END
$$;
