-- Machine health (2026-11-05; docs/superpowers/specs/2026-11-05-saude-e-reparos-design.md).
-- 1) The inventory function accepts the optional top-level group "saude" (the strict schema of the API checks its content).
-- 2) A new notice type for the bell: a disk about to fail, once per machine.
ALTER TYPE "public"."tipo_notificacao" ADD VALUE 'disco_falhando';--> statement-breakpoint

CREATE OR REPLACE FUNCTION agente_inventario(
  p_token_hash text, p_impressao text, p_chave uuid, p_dados jsonb, p_dados_hash text, p_coletado_em timestamptz
) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
  v_anterior inventario_snapshot;
  v_serie text;
  v_serie_ok boolean := false;
  v_usuario text;
  v_so text;
  v_ip text;
  v_anydesk text;
  v_campos text[] := ARRAY[]::text[];
  v_digitado text;
BEGIN
  IF a.id IS NULL THEN
    RETURN 'nao_autorizado';
  END IF;
  IF jsonb_typeof(p_dados) <> 'object' OR EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_dados) k
    WHERE k NOT IN ('agente', 'maquina', 'sistema', 'hardware', 'rede', 'software', 'servicos', 'usuario', 'anydesk', 'saude')
  ) THEN
    RAISE EXCEPTION 'inventario_chave_desconhecida' USING ERRCODE = '22023';
  END IF;

  UPDATE maquinas SET ultimo_contato_em = now(), status_agente = 'com_agente' WHERE id = a.maquina_id;

  IF EXISTS (SELECT 1 FROM inventario_snapshot WHERE agente_id = a.id AND chave_envio = p_chave) THEN
    RETURN 'repetido';
  END IF;
  SELECT * INTO v_anterior FROM inventario_snapshot
  WHERE maquina_id = a.maquina_id ORDER BY recebido_em DESC, id DESC LIMIT 1;
  IF FOUND AND v_anterior.dados_hash = p_dados_hash THEN
    RETURN 'repetido';
  END IF;

  INSERT INTO inventario_snapshot (maquina_id, cliente_id, agente_id, chave_envio, dados, dados_hash, coletado_em)
  VALUES (a.maquina_id, a.cliente_id, a.id, p_chave, p_dados, p_dados_hash, p_coletado_em);

  IF v_anterior.id IS NOT NULL
     AND inventario_resumo_hardware(v_anterior.dados) IS DISTINCT FROM inventario_resumo_hardware(p_dados) THEN
    INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_anteriores, dados_novos)
    VALUES (a.maquina_id, a.cliente_id, NULL, 'troca_hardware',
      inventario_resumo_hardware(v_anterior.dados), inventario_resumo_hardware(p_dados));
  END IF;

  -- Operational fields of the machine record.
  v_serie := nullif(p_dados #>> '{maquina,numeroSerie}', '');
  IF v_serie IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM maquinas WHERE cliente_id = a.cliente_id AND serial = v_serie AND id <> a.maquina_id
  ) THEN
    -- The serial is filled in only when empty (a typed one is never replaced), and never twice
    -- for the same customer (the record has a unique serial per customer).
    v_serie_ok := true;
  END IF;
  v_usuario := nullif(p_dados #>> '{usuario,contaAtual}', '');
  v_so := nullif(concat_ws(' ', p_dados #>> '{sistema,nome}', p_dados #>> '{sistema,versao}')
    || CASE WHEN p_dados #>> '{sistema,build}' IS NOT NULL THEN ' (build ' || (p_dados #>> '{sistema,build}') || ')' ELSE '' END, '');
  v_ip := nullif(p_dados #>> '{rede,ipv4,0}', '');
  v_anydesk := p_dados #>> '{anydesk,id}';
  IF v_anydesk IS NOT NULL AND v_anydesk !~ '^[0-9]{8,12}$' THEN
    v_anydesk := NULL;
  END IF;

  UPDATE maquinas m SET
    serial = CASE WHEN v_serie_ok AND m.serial IS NULL THEN v_serie ELSE m.serial END,
    usuario_atual = coalesce(v_usuario, m.usuario_atual),
    sistema_operacional = coalesce(v_so, m.sistema_operacional),
    ip_interno = coalesce(v_ip, m.ip_interno),
    anydesk_id = coalesce(v_anydesk, m.anydesk_id),
    serial_coletado = coalesce(v_serie, m.serial_coletado)
  WHERE m.id = a.maquina_id;

  -- A collected serial that differs from the TYPED one never replaces it. The team is told: one event for
  -- each distinct pair (typed, collected), never one per collection, so the history does not grow by repetition.
  IF v_serie IS NOT NULL THEN
    SELECT serial INTO v_digitado FROM maquinas WHERE id = a.maquina_id;
    IF nullif(btrim(v_digitado), '') IS NOT NULL AND upper(btrim(v_digitado)) <> upper(btrim(v_serie)) AND NOT EXISTS (
      SELECT 1 FROM eventos_maquina
      WHERE maquina_id = a.maquina_id AND tipo = 'serial_divergente'
        AND dados_novos ->> 'serial_digitado' = v_digitado AND dados_novos ->> 'serial_coletado' = v_serie
    ) THEN
      INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
      VALUES (a.maquina_id, a.cliente_id, NULL, 'serial_divergente',
        jsonb_build_object('serial_digitado', v_digitado, 'serial_coletado', v_serie));
    END IF;
  END IF;

  SELECT array_remove(ARRAY[
    CASE WHEN v_serie_ok AND m.serial = v_serie THEN 'serial' END,
    CASE WHEN v_usuario IS NOT NULL AND m.usuario_atual = v_usuario THEN 'usuario_atual' END,
    CASE WHEN v_so IS NOT NULL AND m.sistema_operacional = v_so THEN 'sistema_operacional' END,
    CASE WHEN v_ip IS NOT NULL AND m.ip_interno = v_ip THEN 'ip_interno' END,
    CASE WHEN v_anydesk IS NOT NULL AND m.anydesk_id = v_anydesk THEN 'anydesk_id' END
  ], NULL) INTO v_campos FROM maquinas m WHERE m.id = a.maquina_id;
  UPDATE maquinas m SET campos_coletados = ARRAY(
    SELECT DISTINCT c FROM unnest(m.campos_coletados || v_campos) c ORDER BY c
  ) WHERE m.id = a.maquina_id;

  -- A disk about to fail, or a SSD past 90% of its life (2026-11-05, health design): the managers and admins get ONE notice in the
  -- bell for the machine, never one per inventory. The notice carries no text from the machine: the screen shows the machine's name.
  IF jsonb_typeof(p_dados #> '{saude,discos}') = 'array' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_dados #> '{saude,discos}') d
    WHERE d ->> 'falhaPrevista' = 'true' OR coalesce((d ->> 'desgastePercent')::int, 0) > 90
  ) AND NOT EXISTS (
    SELECT 1 FROM notificacoes WHERE tipo = 'disco_falhando' AND referencia_id = a.maquina_id
  ) THEN
    INSERT INTO notificacoes (destinatario_id, cliente_id, canal, tipo, referencia_id, status, enviada_em)
    SELECT DISTINCT u.id, a.cliente_id, 'painel'::canal_notificacao, 'disco_falhando'::tipo_notificacao, a.maquina_id,
      'enviada'::status_notificacao, now()
    FROM usuarios u
    JOIN usuario_perfis up ON up.usuario_id = u.id
    JOIN perfis p ON p.id = up.perfil_id
    WHERE u.ativo AND u.tipo = 'equipe' AND p.codigo IN ('gestor', 'admin');
  END IF;
  RETURN 'gravado';
END
$$;
