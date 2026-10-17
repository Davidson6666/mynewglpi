ALTER TABLE "chamados" ADD COLUMN "contato_retorno" text;--> statement-breakpoint
ALTER TABLE "chamados" ADD CONSTRAINT "chamados_contato_retorno" CHECK ("chamados"."contato_retorno" is null or length("chamados"."contato_retorno") between 1 and 60);
--> statement-breakpoint
-- Step 8 (customer opens a ticket, docs/etapa-4.md).

-- 1. The portal computes deadlines like the team does, but customers cannot read the SLA
-- policy, business hours or holidays (team-only RLS). Instead of opening those tables, three
-- narrow SECURITY DEFINER readers return only what the deadline needs. The policy reader
-- answers only for a customer the caller may see.
CREATE FUNCTION app_politica_sla(p_cliente uuid, p_urgencia urgencia) RETURNS SETOF politicas_sla
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT * FROM politicas_sla
  WHERE urgencia = p_urgencia
    AND (cliente_id IS NULL OR cliente_id = p_cliente)
    AND p_cliente IN (SELECT app_clientes_visiveis())
$$;

CREATE FUNCTION app_horarios_expediente() RETURNS SETOF horarios_expediente
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$ SELECT * FROM horarios_expediente WHERE app_usuario_id() IS NOT NULL $$;

CREATE FUNCTION app_feriados() RETURNS SETOF feriados
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$ SELECT * FROM feriados WHERE app_usuario_id() IS NOT NULL AND data >= current_date - 400 $$;

REVOKE ALL ON FUNCTION app_politica_sla(uuid, urgencia), app_horarios_expediente(), app_feriados() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_politica_sla(uuid, urgencia), app_horarios_expediente(), app_feriados() TO glpi_app;

-- 2. Customer ticket trigger, now also bounding the text a customer can send (the API
-- validates too) and freezing the new contact column on confirm/reopen.
CREATE OR REPLACE FUNCTION chamados_restringir_cliente() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_maquina maquinas;
  v_recentes integer;
BEGIN
  IF coalesce(app_usuario_tipo() <> 'cliente', true) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'aberto' OR NEW.responsavel_id IS NOT NULL OR NEW.urgencia_confirmada IS NOT NULL
      OR NEW.primeiro_atendimento_em IS NOT NULL OR NEW.resolvido_em IS NOT NULL
      OR NEW.fechado_em IS NOT NULL OR NEW.prazo_confirmacao IS NOT NULL
      OR NEW.resumo_solucao IS NOT NULL OR NEW.reaberturas <> 0 THEN
      RAISE EXCEPTION 'chamado_cliente_campos' USING ERRCODE = '42501';
    END IF;
    -- Customer limits: title up to 80 characters (the team may use up to 120).
    IF length(NEW.titulo) > 80 OR length(NEW.descricao) > 5000 THEN
      RAISE EXCEPTION 'chamado_cliente_campos' USING ERRCODE = '42501';
    END IF;
    NEW.aberto_em := now();

    IF NEW.maquina_id IS NOT NULL THEN
      SELECT * INTO v_maquina FROM maquinas WHERE id = NEW.maquina_id;
      IF v_maquina.unidade_id IS DISTINCT FROM NEW.unidade_id
        OR (NEW.setor_id IS NOT NULL AND NEW.setor_id IS DISTINCT FROM v_maquina.setor_id) THEN
        RAISE EXCEPTION 'chamado_cliente_maquina' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.setor_id IS NOT NULL THEN
      RAISE EXCEPTION 'chamado_cliente_campos' USING ERRCODE = '42501';
    END IF;

    -- 20 tickets per user per rolling hour (approved limit), checked here in the database.
    -- The lock serializes concurrent requests of the same user so the count cannot be raced.
    PERFORM pg_advisory_xact_lock(hashtext('chamados_por_hora:' || NEW.solicitante_id::text));
    SELECT count(*) INTO v_recentes FROM chamados
    WHERE solicitante_id = NEW.solicitante_id AND aberto_em > now() - interval '1 hour';
    IF v_recentes >= 20 THEN
      RAISE EXCEPTION 'limite_chamados_hora' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE: only confirming (resolvido -> fechado) or reopening (from resolvido/fechado).
  IF OLD.status NOT IN ('resolvido', 'fechado')
    OR NEW.status NOT IN ('fechado', 'aberto', 'em_atendimento')
    OR NEW.status = OLD.status THEN
    RAISE EXCEPTION 'chamado_cliente_transicao' USING ERRCODE = '42501';
  END IF;
  IF NEW.reaberturas NOT IN (OLD.reaberturas, OLD.reaberturas + 1)
    OR NEW.unidade_id IS DISTINCT FROM OLD.unidade_id
    OR NEW.setor_id IS DISTINCT FROM OLD.setor_id
    OR NEW.maquina_id IS DISTINCT FROM OLD.maquina_id
    OR NEW.solicitante_id IS DISTINCT FROM OLD.solicitante_id
    OR NEW.solicitante_nome IS DISTINCT FROM OLD.solicitante_nome
    OR NEW.titulo IS DISTINCT FROM OLD.titulo
    OR NEW.descricao IS DISTINCT FROM OLD.descricao
    OR NEW.urgencia_declarada IS DISTINCT FROM OLD.urgencia_declarada
    OR NEW.urgencia_confirmada IS DISTINCT FROM OLD.urgencia_confirmada
    OR NEW.categoria_id IS DISTINCT FROM OLD.categoria_id
    OR NEW.contato_retorno IS DISTINCT FROM OLD.contato_retorno
    OR NEW.responsavel_id IS DISTINCT FROM OLD.responsavel_id
    OR NEW.aberto_em IS DISTINCT FROM OLD.aberto_em
    OR NEW.primeiro_atendimento_em IS DISTINCT FROM OLD.primeiro_atendimento_em
    OR NEW.resumo_solucao IS DISTINCT FROM OLD.resumo_solucao
    OR NEW.chamado_origem_id IS DISTINCT FROM OLD.chamado_origem_id THEN
    RAISE EXCEPTION 'chamado_cliente_campos' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
