-- ==========================================================================================
-- Repairs, service control and uninstall (David, 2026-11-05; docs/superpowers/specs/2026-11-05-saude-e-reparos-design.md).
-- New codes of the fixed catalog and ONE new parameter, `alvo`: the name of a service or of a program. It is the second text that
-- travels from the server to the agent (the first is the new computer name), so it is checked three times: by the API schema, by the
-- request function below (format AND presence in the machine's last inventory) and by the constraint acoes_remotas_alvo. The agent
-- checks it again and uses it only as a lookup key, never as a command. The application role still cannot write the table.
-- A deep repair takes up to an hour: the "action in progress" window of the request function is 75 minutes for it and 15 for the rest.
-- ==========================================================================================

ALTER TABLE "acoes_remotas" ADD COLUMN "alvo" text;--> statement-breakpoint

ALTER TABLE acoes_remotas DROP CONSTRAINT acoes_remotas_acao_valida;--> statement-breakpoint
ALTER TABLE acoes_remotas ADD CONSTRAINT acoes_remotas_acao_valida CHECK (acao IN
  ('impressora_reiniciar', 'impressora_limpar_fila', 'rede_limpar_dns', 'rede_renovar_ip', 'limpar_temporarios', 'reiniciar', 'gerar_nfo',
   'renomear_computador', 'correcao_rapida', 'correcao_profunda', 'rede_redefinir', 'windows_update_buscar', 'servico_parar',
   'servico_iniciar', 'servico_reiniciar', 'programa_desinstalar', 'medir_temperatura'));--> statement-breakpoint

ALTER TABLE acoes_remotas DROP CONSTRAINT acoes_remotas_parametros;--> statement-breakpoint
ALTER TABLE acoes_remotas ADD CONSTRAINT acoes_remotas_parametros CHECK (
  (acao = 'renomear_computador' AND nome_novo IS NOT NULL AND alvo IS NULL)
  OR (acao IN ('servico_parar', 'servico_iniciar', 'servico_reiniciar', 'programa_desinstalar')
      AND alvo IS NOT NULL AND nome_novo IS NULL AND NOT reiniciar_depois AND NOT atualizar_nome_sistema)
  OR (acao <> 'renomear_computador' AND acao NOT IN ('servico_parar', 'servico_iniciar', 'servico_reiniciar', 'programa_desinstalar')
      AND nome_novo IS NULL AND alvo IS NULL AND NOT reiniciar_depois AND NOT atualizar_nome_sistema));--> statement-breakpoint

-- A service name is plain; a program name is a printable text of up to 200 characters (no control characters).
ALTER TABLE acoes_remotas ADD CONSTRAINT acoes_remotas_alvo CHECK (
  alvo IS NULL
  OR (acao LIKE 'servico\_%' AND alvo ~ '^[A-Za-z0-9_.-]{1,80}$')
  OR (acao = 'programa_desinstalar' AND char_length(alvo) BETWEEN 1 AND 200 AND alvo !~ '[\u0001-\u001f\u007f-\u009f]'));--> statement-breakpoint
GRANT SELECT (alvo) ON acoes_remotas TO glpi_app;--> statement-breakpoint

DROP FUNCTION acao_remota_pedir(uuid, text, integer, text, boolean, boolean);--> statement-breakpoint
CREATE FUNCTION acao_remota_pedir(
  p_maquina uuid, p_acao text, p_prazo integer,
  p_nome_novo text DEFAULT NULL, p_reiniciar_depois boolean DEFAULT false, p_atualizar_nome boolean DEFAULT false,
  p_alvo text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  m maquinas;
  c clientes;
  v_id uuid;
  v_prazo integer;
  v_inventario jsonb;
  v_alvo text := nullif(btrim(p_alvo), '');
  v_com_alvo boolean := p_acao IN ('servico_parar', 'servico_iniciar', 'servico_reiniciar', 'programa_desinstalar');
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('executar_acoes_remotas') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM maquinas WHERE id = p_maquina AND cliente_id IN (SELECT app_clientes_visiveis()) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_acao NOT IN ('impressora_reiniciar', 'impressora_limpar_fila', 'rede_limpar_dns', 'rede_renovar_ip', 'limpar_temporarios', 'reiniciar', 'gerar_nfo',
                    'renomear_computador', 'correcao_rapida', 'correcao_profunda', 'rede_redefinir', 'windows_update_buscar',
                    'servico_parar', 'servico_iniciar', 'servico_reiniciar', 'programa_desinstalar', 'medir_temperatura') THEN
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
  -- The target: only the four actions that take one, and a well-formed name.
  IF v_com_alvo THEN
    IF v_alvo IS NULL THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
    IF p_acao = 'programa_desinstalar' THEN
      IF char_length(v_alvo) > 200 OR v_alvo ~ '[\u0001-\u001f\u007f-\u009f]' THEN
        RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
      END IF;
    ELSIF v_alvo !~ '^[A-Za-z0-9_.-]{1,80}$' THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
  ELSIF p_alvo IS NOT NULL THEN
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
  -- The target must be in what the machine itself last reported: a service in its list of services, a program in its list of programs.
  IF v_com_alvo THEN
    SELECT s.dados INTO v_inventario FROM inventario_snapshot s
      JOIN agentes ag ON ag.id = s.agente_id AND ag.revogado_em IS NULL
      WHERE s.maquina_id = m.id ORDER BY s.recebido_em DESC, s.id DESC LIMIT 1;
    IF v_inventario IS NULL OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(coalesce(v_inventario -> (CASE WHEN p_acao = 'programa_desinstalar' THEN 'software' ELSE 'servicos' END), '[]'::jsonb)) x
      WHERE x ->> 'nome' = v_alvo
    ) THEN
      RAISE EXCEPTION 'alvo_fora_do_inventario';
    END IF;
  END IF;
  -- One action at a time per machine; a deep repair keeps the machine busy for 75 minutes, the others for 15.
  IF EXISTS (SELECT 1 FROM acoes_remotas WHERE maquina_id = m.id AND concluida_em IS NULL
             AND pedida_em > now() - (CASE WHEN acao = 'correcao_profunda' THEN interval '75 minutes' ELSE interval '15 minutes' END)
             AND (entregue_em IS NOT NULL OR expira_em > now())) THEN
    RAISE EXCEPTION 'acao_em_andamento';
  END IF;
  IF (SELECT count(*) FROM acoes_remotas WHERE maquina_id = m.id AND pedida_em > now() - interval '1 hour') >= 20 THEN
    RAISE EXCEPTION 'muitas_acoes';
  END IF;
  INSERT INTO acoes_remotas (cliente_id, maquina_id, acao, prazo_segundos, pedida_por_id, expira_em,
                             nome_novo, reiniciar_depois, atualizar_nome_sistema, alvo)
  VALUES (m.cliente_id, m.id, p_acao, v_prazo, app_usuario_id(), now() + interval '10 minutes',
          CASE WHEN p_acao = 'renomear_computador' THEN p_nome_novo END,
          p_acao = 'renomear_computador' AND coalesce(p_reiniciar_depois, false),
          p_acao = 'renomear_computador' AND coalesce(p_atualizar_nome, false),
          CASE WHEN v_com_alvo THEN v_alvo END)
  RETURNING id INTO v_id;
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
  VALUES (m.id, m.cliente_id, app_usuario_id(), 'acao_remota_pedida',
          jsonb_strip_nulls(jsonb_build_object('acao', p_acao, 'id', v_id,
            'nomeNovo', CASE WHEN p_acao = 'renomear_computador' THEN p_nome_novo END,
            'alvo', CASE WHEN v_com_alvo THEN v_alvo END)));
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'acao_remota_pedida', 'maquinas', m.id, m.cliente_id);
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION acao_remota_pedir(uuid, text, integer, text, boolean, boolean, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION acao_remota_pedir(uuid, text, integer, text, boolean, boolean, text) TO glpi_app;--> statement-breakpoint

-- What the agent receives: as before plus, only for the four actions that take one, the target.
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
      || jsonb_strip_nulls(jsonb_build_object('nomeNovo', v.nome_novo, 'alvo', v.alvo,
           'reiniciarDepois', CASE WHEN v.acao = 'renomear_computador' THEN v.reiniciar_depois END))));
END
$$;
