-- ==========================================================================================
-- The reading of the Windows tweaks brings one line "id:estado" per tweak of the catalog. The limit of 30 texts per result (made for the
-- titles of the Windows Update search) cut it at 30: found on the first real test (2026-11-21), when the other half of the 60 tweaks
-- showed "sem leitura". Now the limit depends on the action: 200 for ajuste_ler, still 30 for every other action.
--   * acao_detalhes_validos(d, acao): the same checks as the one-argument function, with the maximum by action;
--   * the table constraint and the result function of the agent use it (the function of 0065 with that one call changed).
-- The one-argument function stays (nothing uses it any more). No history table changes.
-- ==========================================================================================

CREATE FUNCTION acao_detalhes_validos(d jsonb, p_acao text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT d IS NULL OR (
    jsonb_typeof(d) = 'array'
    AND jsonb_array_length(d) <= (CASE WHEN p_acao = 'ajuste_ler' THEN 200 ELSE 30 END)
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(d) e
      WHERE jsonb_typeof(e) <> 'string' OR char_length(e #>> '{}') NOT BETWEEN 1 AND 200 OR (e #>> '{}') ~ '[\u0001-\u001f\u007f-\u009f]'
    )
  )
$$;--> statement-breakpoint

ALTER TABLE acoes_remotas DROP CONSTRAINT acoes_remotas_detalhes;--> statement-breakpoint
ALTER TABLE acoes_remotas ADD CONSTRAINT acoes_remotas_detalhes CHECK (acao_detalhes_validos(detalhes, acao)
  AND (detalhes IS NULL OR acao IN ('windows_update_buscar', 'papel_de_parede_ler', 'ajuste_ler')));--> statement-breakpoint

CREATE OR REPLACE FUNCTION agente_acao_resultado(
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
  IF p_detalhes IS NOT NULL AND (v.acao NOT IN ('windows_update_buscar', 'papel_de_parede_ler', 'ajuste_ler') OR NOT acao_detalhes_validos(p_detalhes, v.acao)) THEN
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
  -- The tweaks (2026-11-19): an apply or undo that worked sets the state of that tweak; a reading sets every line "id:estado" it brought
  -- (only ids of the catalog and known states; anything else is ignored).
  IF p_resultado = 'concluida' AND v.acao IN ('ajuste_aplicar', 'ajuste_desfazer') AND v.alvo IS NOT NULL THEN
    INSERT INTO ajustes_da_maquina (maquina_id, cliente_id, ajuste, estado, atualizado_em, por_id)
    VALUES (v.maquina_id, v.cliente_id, v.alvo, CASE WHEN v.acao = 'ajuste_aplicar' THEN 'aplicado' ELSE 'nao_aplicado' END, now(), v.pedida_por_id)
    ON CONFLICT (maquina_id, ajuste) DO UPDATE SET estado = EXCLUDED.estado, atualizado_em = EXCLUDED.atualizado_em, por_id = EXCLUDED.por_id;
  END IF;
  IF p_resultado = 'concluida' AND v.acao = 'ajuste_ler' AND p_detalhes IS NOT NULL THEN
    INSERT INTO ajustes_da_maquina (maquina_id, cliente_id, ajuste, estado, atualizado_em, por_id)
    SELECT v.maquina_id, v.cliente_id, split_part(e, ':', 1), split_part(e, ':', 2), now(), v.pedida_por_id
    FROM jsonb_array_elements_text(p_detalhes) e
    WHERE e ~ '^[a-z0-9_]{1,60}:[a-z_]{1,20}$'
      AND split_part(e, ':', 1) IN (SELECT id FROM ajustes_catalogo)
      AND split_part(e, ':', 2) IN ('aplicado', 'nao_aplicado', 'parcial', 'desconhecido')
    ON CONFLICT (maquina_id, ajuste) DO UPDATE SET estado = EXCLUDED.estado, atualizado_em = EXCLUDED.atualizado_em, por_id = EXCLUDED.por_id;
  END IF;
  RETURN 'ok';
END
$$;--> statement-breakpoint
