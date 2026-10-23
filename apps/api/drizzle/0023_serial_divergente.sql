-- Stage 5, step 3 (approved by David on 2026-10-23): alert of divergent serial.
-- The agent's collected serial never replaces a typed one. When they differ, the team sees a banner on the
-- machine record and a card on the panel until someone confirms which serial is right. This migration:
--  1. adds the event type 'serial_divergente' to the machine history (a history table: insert only);
--  2. adds to maquinas the last collected serial and the confirmation (typed serial and collected serial that
--     were confirmed, when and by whom). The application cannot write these columns (the trigger below), and
--     the confirmation columns have ONE way in: maquina_confirmar_serial, through its own mark;
--  3. makes agente_inventario remember the collected serial and write the event once per distinct pair;
--  4. adds the function the team calls to confirm ("keep the typed serial"), with the permission and portfolio
--     checks of the other agent functions, and the pure rule that says "divergent".
-- Nothing is deleted or updated in any history table.

ALTER TYPE "public"."tipo_evento_maquina" ADD VALUE 'serial_divergente';--> statement-breakpoint
ALTER TABLE "maquinas" ADD COLUMN "serial_coletado" text;--> statement-breakpoint
ALTER TABLE "maquinas" ADD COLUMN "serial_confirmado_digitado" text;--> statement-breakpoint
ALTER TABLE "maquinas" ADD COLUMN "serial_confirmado_coletado" text;--> statement-breakpoint
ALTER TABLE "maquinas" ADD COLUMN "serial_confirmado_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "maquinas" ADD COLUMN "serial_confirmado_por_id" uuid;--> statement-breakpoint
ALTER TABLE "maquinas" ADD CONSTRAINT "maquinas_serial_confirmado_por_id_usuarios_id_fk" FOREIGN KEY ("serial_confirmado_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maquinas" ADD CONSTRAINT "maquinas_serial_confirmado_completo" CHECK (("maquinas"."serial_confirmado_digitado" is null and "maquinas"."serial_confirmado_coletado" is null and "maquinas"."serial_confirmado_em" is null and "maquinas"."serial_confirmado_por_id" is null) or ("maquinas"."serial_confirmado_digitado" is not null and "maquinas"."serial_confirmado_coletado" is not null and "maquinas"."serial_confirmado_em" is not null and "maquinas"."serial_confirmado_por_id" is not null));--> statement-breakpoint

-- ---------- The application cannot write the agent's and the confirmation's columns ----------
CREATE OR REPLACE FUNCTION maquinas_restringir_campos() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- The confirmation of a divergent serial has ONE way in: maquina_confirmar_serial, which marks its own
  -- transaction. Nobody else changes these columns, not even the other functions of the owner. The application
  -- role never does: setting the mark by itself is not enough for it, it is refused further down.
  IF (NEW.serial_confirmado_digitado, NEW.serial_confirmado_coletado, NEW.serial_confirmado_em, NEW.serial_confirmado_por_id)
     IS DISTINCT FROM
     (OLD.serial_confirmado_digitado, OLD.serial_confirmado_coletado, OLD.serial_confirmado_em, OLD.serial_confirmado_por_id)
     AND coalesce(current_setting('app.confirmando_serial', true), '') <> 'on' THEN
    RAISE EXCEPTION 'maquina_campo_somente_leitura' USING ERRCODE = '42501';
  END IF;
  IF app_eh_dono('maquinas') THEN
    RETURN NEW;
  END IF;
  IF NEW.cliente_id IS DISTINCT FROM OLD.cliente_id THEN
    RAISE EXCEPTION 'maquina_cliente_imutavel' USING ERRCODE = '42501';
  END IF;
  IF (NEW.status_agente, NEW.ultimo_contato_em, NEW.campos_coletados, NEW.serial_coletado,
      NEW.serial_confirmado_digitado, NEW.serial_confirmado_coletado, NEW.serial_confirmado_em, NEW.serial_confirmado_por_id)
     IS DISTINCT FROM (OLD.status_agente, OLD.ultimo_contato_em, OLD.campos_coletados, OLD.serial_coletado,
      OLD.serial_confirmado_digitado, OLD.serial_confirmado_coletado, OLD.serial_confirmado_em, OLD.serial_confirmado_por_id) THEN
    RAISE EXCEPTION 'maquina_campo_somente_leitura' USING ERRCODE = '42501';
  END IF;
  IF NOT app_tem_permissao('cadastrar_maquinas')
     AND (NEW.nome, NEW.patrimonio, NEW.serial, NEW.nota_fiscal, NEW.garantia_ate, NEW.unidade_id, NEW.ativo)
         IS DISTINCT FROM
         (OLD.nome, OLD.patrimonio, OLD.serial, OLD.nota_fiscal, OLD.garantia_ate, OLD.unidade_id, OLD.ativo)
  THEN
    RAISE EXCEPTION 'maquina_campo_de_gestao' USING ERRCODE = '42501';
  END IF;
  NEW.campos_coletados := ARRAY(
    SELECT c FROM unnest(OLD.campos_coletados) c
    WHERE NOT (
      (c = 'serial' AND NEW.serial IS DISTINCT FROM OLD.serial)
      OR (c = 'usuario_atual' AND NEW.usuario_atual IS DISTINCT FROM OLD.usuario_atual)
      OR (c = 'sistema_operacional' AND NEW.sistema_operacional IS DISTINCT FROM OLD.sistema_operacional)
      OR (c = 'ip_interno' AND NEW.ip_interno IS DISTINCT FROM OLD.ip_interno)
      OR (c = 'anydesk_id' AND NEW.anydesk_id IS DISTINCT FROM OLD.anydesk_id)
    )
  );
  RETURN NEW;
END
$$;

-- ---------- The pure rule: "the typed serial and the collected one differ, and nobody confirmed this pair" ----------
-- IMMUTABLE: it reads no table, only its four arguments. Capitals and spaces at the ends do not count as a
-- difference, and an empty serial (null, '' or only spaces) is never a divergence.
CREATE FUNCTION serial_divergente(p_digitado text, p_coletado text, p_conf_digitado text, p_conf_coletado text)
RETURNS boolean
LANGUAGE sql IMMUTABLE
AS $$
  SELECT nullif(btrim(p_digitado), '') IS NOT NULL AND nullif(btrim(p_coletado), '') IS NOT NULL
    AND upper(btrim(p_digitado)) <> upper(btrim(p_coletado))
    AND NOT (p_conf_digitado IS NOT DISTINCT FROM p_digitado AND p_conf_coletado IS NOT DISTINCT FROM p_coletado)
$$;

-- ---------- The inventory function: remembers the collected serial and writes the event once per pair ----------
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
    WHERE k NOT IN ('agente', 'maquina', 'sistema', 'hardware', 'rede', 'software', 'servicos', 'usuario', 'anydesk')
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
  RETURN 'gravado';
END
$$;

-- ---------- The team confirms "the typed serial is the right one" ----------
-- (To adopt the collected serial instead, the team edits the serial of the machine as usual: then they are
-- equal and the alert goes away by itself.)
CREATE FUNCTION maquina_confirmar_serial(p_maquina uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  m maquinas := agente_exigir_equipe(p_maquina);
BEGIN
  IF NOT serial_divergente(m.serial, m.serial_coletado, m.serial_confirmado_digitado, m.serial_confirmado_coletado) THEN
    RETURN false;
  END IF;
  PERFORM set_config('app.confirmando_serial', 'on', true); -- the only way past the trigger for these columns
  UPDATE maquinas SET
    serial_confirmado_digitado = m.serial,
    serial_confirmado_coletado = m.serial_coletado,
    serial_confirmado_em = now(),
    serial_confirmado_por_id = app_usuario_id()
  WHERE id = m.id;
  PERFORM set_config('app.confirmando_serial', 'off', true);
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, detalhes)
  VALUES (app_usuario_id(), 'maquina_alterada', 'maquinas', m.id, m.cliente_id,
    jsonb_build_object('campo', 'serial_divergente_confirmado'));
  RETURN true;
END
$$;

-- ---------- Who can call what ----------
REVOKE ALL ON FUNCTION serial_divergente(text, text, text, text), maquina_confirmar_serial(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION serial_divergente(text, text, text, text), maquina_confirmar_serial(uuid) TO glpi_app;
