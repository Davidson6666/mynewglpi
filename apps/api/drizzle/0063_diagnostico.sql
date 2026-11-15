-- ==========================================================================================
-- Diagnosis and logs (David, 2026-11-15; docs/superpowers/specs/2026-11-15-diagnostico-e-logs-design.md): the agent records FIXED codes with a
-- date; the system joins the code with the recipe (the catalog is in the shared package, not here). The history is insert-only, kept for a
-- period (30 days by default) and read only by the team of the customer. The agent writes through a function that knows who it is by the token.
-- ==========================================================================================
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'diagnostico_consultado';--> statement-breakpoint

CREATE TABLE "agente_eventos" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "cliente_id" uuid NOT NULL,
  "maquina_id" uuid NOT NULL,
  "codigo" text NOT NULL,
  "ocorrido_em" timestamp with time zone NOT NULL,
  "recebido_em" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "agente_eventos_cliente_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id"),
  CONSTRAINT "agente_eventos_maquina_fk" FOREIGN KEY ("maquina_id", "cliente_id") REFERENCES "public"."maquinas"("id", "cliente_id"),
  CONSTRAINT "agente_eventos_codigo" CHECK ("codigo" ~ '^[A-Z][A-Z_]{2,39}$'),
  -- A resend never duplicates: one row per machine, code and moment.
  CONSTRAINT "agente_eventos_unico" UNIQUE ("maquina_id", "codigo", "ocorrido_em")
);--> statement-breakpoint
CREATE INDEX "agente_eventos_cliente_idx" ON "agente_eventos" USING btree ("cliente_id", "ocorrido_em" DESC);--> statement-breakpoint
CREATE INDEX "agente_eventos_recebido_idx" ON "agente_eventos" USING btree ("recebido_em");--> statement-breakpoint

ALTER TABLE agente_eventos ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY agente_eventos_ler ON agente_eventos FOR SELECT
  USING (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
GRANT SELECT ON agente_eventos TO glpi_app;--> statement-breakpoint

-- The agent sends a batch of events. NULL = the agent is not recognized. Each event is checked on its own: a malformed code, a date in the future
-- (more than 5 minutes), a date older than 30 days or the 500th event of the machine in the last hour is counted as refused, never stored.
CREATE FUNCTION agente_eventos_registrar(p_token_hash text, p_impressao text, p_eventos jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
  e jsonb;
  v_quando timestamptz;
  v_n integer;
  v_gravados integer := 0;
  v_recusados integer := 0;
  v_recentes integer;
BEGIN
  IF a.id IS NULL THEN
    RETURN NULL;
  END IF;
  IF jsonb_typeof(p_eventos) <> 'array' OR jsonb_array_length(p_eventos) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'eventos_invalidos' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) INTO v_recentes FROM agente_eventos WHERE maquina_id = a.maquina_id AND recebido_em > now() - interval '1 hour';
  FOR e IN SELECT * FROM jsonb_array_elements(p_eventos) LOOP
    BEGIN
      IF jsonb_typeof(e) <> 'object' OR (e ->> 'codigo') IS NULL OR (e ->> 'codigo') !~ '^[A-Z][A-Z_]{2,39}$' THEN
        v_recusados := v_recusados + 1;
        CONTINUE;
      END IF;
      v_quando := (e ->> 'ocorridoEm')::timestamptz;
      IF v_quando IS NULL OR v_quando > now() + interval '5 minutes' OR v_quando < now() - interval '30 days'
         OR v_recentes + v_gravados >= 500 THEN
        v_recusados := v_recusados + 1;
        CONTINUE;
      END IF;
      INSERT INTO agente_eventos (cliente_id, maquina_id, codigo, ocorrido_em)
      VALUES (a.cliente_id, a.maquina_id, e ->> 'codigo', v_quando)
      ON CONFLICT (maquina_id, codigo, ocorrido_em) DO NOTHING;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      v_gravados := v_gravados + v_n;
    EXCEPTION WHEN data_exception THEN
      v_recusados := v_recusados + 1;
    END;
  END LOOP;
  RETURN jsonb_build_object('gravados', v_gravados, 'recusados', v_recusados);
END
$$;--> statement-breakpoint

-- Retention: removes what is older than the period (7 to 3650 days) and audits the total (only when something was removed).
CREATE FUNCTION agente_eventos_limpar(p_dias integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_total integer;
BEGIN
  IF p_dias IS NULL OR p_dias NOT BETWEEN 7 AND 3650 THEN
    RAISE EXCEPTION 'retencao_prazo_minimo' USING ERRCODE = '22023';
  END IF;
  DELETE FROM agente_eventos WHERE recebido_em < now() - make_interval(days => p_dias);
  GET DIAGNOSTICS v_total = ROW_COUNT;
  IF v_total > 0 THEN
    INSERT INTO auditoria (usuario_id, acao, entidade, detalhes)
    VALUES (NULL, 'retencao_executada', 'agente_eventos',
            jsonb_build_object('total_removido', v_total, 'prazo_dias', p_dias, 'origem', 'agendada'));
  END IF;
  RETURN v_total;
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION agente_eventos_registrar(text, text, jsonb), agente_eventos_limpar(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION agente_eventos_registrar(text, text, jsonb) TO glpi_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION agente_eventos_limpar(integer) TO glpi_sistema;
