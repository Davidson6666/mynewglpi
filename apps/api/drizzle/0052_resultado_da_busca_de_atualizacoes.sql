-- The real result of the update search (David, 2026-11-06: "mostra o resultado completo e de verdade"). Besides the counts (numbers), the
-- agent now reports a short list of TITLES of the updates Windows Update found. It is the first text that comes back from an agent in the
-- result of an action, so it is checked three times: by the API schema, by the result function below and by a table constraint, and only
-- the action windows_update_buscar may carry it. At most 30 texts of 1 to 200 characters, no control characters.
ALTER TABLE "acoes_remotas" ADD COLUMN "detalhes" jsonb;--> statement-breakpoint

CREATE FUNCTION acao_detalhes_validos(d jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT d IS NULL OR (
    jsonb_typeof(d) = 'array' AND jsonb_array_length(d) <= 30
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(d) e
      WHERE jsonb_typeof(e) <> 'string' OR char_length(e #>> '{}') NOT BETWEEN 1 AND 200 OR (e #>> '{}') ~ '[\u0001-\u001f\u007f-\u009f]'
    )
  )
$$;--> statement-breakpoint

ALTER TABLE acoes_remotas ADD CONSTRAINT acoes_remotas_detalhes CHECK (acao_detalhes_validos(detalhes) AND (detalhes IS NULL OR acao = 'windows_update_buscar'));--> statement-breakpoint
GRANT SELECT (detalhes) ON acoes_remotas TO glpi_app;--> statement-breakpoint

-- The result function with the new argument (the old one with six arguments is dropped so a call can never be ambiguous).
DROP FUNCTION agente_acao_resultado(text, text, uuid, text, text, jsonb);--> statement-breakpoint
CREATE FUNCTION agente_acao_resultado(
  p_token_hash text, p_impressao text, p_id uuid, p_resultado text, p_codigo text, p_numeros jsonb,
  p_detalhes jsonb DEFAULT NULL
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
  -- The list of texts (2026-11-06): only the update search, within the limits. Anything else is refused and the action stays open.
  IF p_detalhes IS NOT NULL AND (v.acao <> 'windows_update_buscar' OR NOT acao_detalhes_validos(p_detalhes)) THEN
    RAISE EXCEPTION 'resultado_invalido' USING ERRCODE = '22023';
  END IF;
  UPDATE acoes_remotas SET concluida_em = now(), resultado = p_resultado, codigo_resultado = p_codigo, numeros = p_numeros,
    detalhes = nullif(p_detalhes, '[]'::jsonb) WHERE id = v.id;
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
--> statement-breakpoint
REVOKE ALL ON FUNCTION agente_acao_resultado(text, text, uuid, text, text, jsonb, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION agente_acao_resultado(text, text, uuid, text, text, jsonb, jsonb) TO glpi_app;
