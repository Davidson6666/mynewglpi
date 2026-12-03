-- ==========================================================================================
-- Fleet alerts (docs/superpowers/specs/2026-11-28-operacao-da-frota-design.md, section 2; plan 2026-12-03-alertas-da-frota.md).
-- Two operational tables, written ONLY by the scheduled job through the functions below (glpi_sistema); nobody else can read or write them
-- (RLS on, no policy, no grant). They hold counts, customer ids and the alert text (never a ticket, an event text or a person):
--   * frota_amostras: once a minute, how many machines are online, total and per customer. Kept 30 days (PROVISIONAL, passed by the job).
--   * alertas_da_frota: every alert, sent, simulated or failed. Insert only (no function updates or deletes it); it is also the 1 hour
--     repeat guard and the way to read the texts while the Telegram is still in simulated mode.
-- No customer-data table and no history table changes.
-- ==========================================================================================

CREATE TABLE "frota_amostras" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "agora" timestamp with time zone DEFAULT now() NOT NULL,
  -- {"TODOS": n, "<clienteId>": n, ...}
  "online" jsonb NOT NULL,
  CONSTRAINT "frota_amostras_online" CHECK (jsonb_typeof("online") = 'object')
);--> statement-breakpoint
CREATE INDEX "frota_amostras_agora_idx" ON "frota_amostras" USING btree ("agora");--> statement-breakpoint

CREATE TABLE "alertas_da_frota" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "chave" text NOT NULL,
  "tipo" text NOT NULL,
  "texto" text NOT NULL,
  "modo" text NOT NULL,
  "motivo_falha" text,
  "criado_em" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "alertas_da_frota_tipo" CHECK ("tipo" IN ('geral', 'cliente')),
  CONSTRAINT "alertas_da_frota_modo" CHECK ("modo" IN ('simulado', 'enviado', 'falhou')),
  CONSTRAINT "alertas_da_frota_chave" CHECK ("chave" ~ '^(geral|cliente:[0-9a-f-]{36})$'),
  CONSTRAINT "alertas_da_frota_texto" CHECK (char_length("texto") BETWEEN 1 AND 500),
  -- A short code only (never the message of the Telegram API, which could carry the URL with the token).
  CONSTRAINT "alertas_da_frota_motivo" CHECK ("motivo_falha" IS NULL OR "motivo_falha" ~ '^[a-z0-9_]{1,40}$')
);--> statement-breakpoint
CREATE INDEX "alertas_da_frota_chave_idx" ON "alertas_da_frota" USING btree ("chave", "criado_em" DESC);--> statement-breakpoint

ALTER TABLE frota_amostras ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE alertas_da_frota ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

-- Takes the sample of now (machines with an agent that spoke in the last 15 minutes, the same window as MINUTOS_SEM_CONTATO_OFFLINE),
-- drops the samples older than the period (1 to 365 days) and returns it as {"agora": ..., "online": {...}}.
CREATE FUNCTION frota_amostra_registrar(p_retencao_dias integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_online jsonb;
  v_agora timestamptz := now();
BEGIN
  IF p_retencao_dias IS NULL OR p_retencao_dias NOT BETWEEN 1 AND 365 THEN
    RAISE EXCEPTION 'retencao_prazo_invalido' USING ERRCODE = '22023';
  END IF;
  SELECT jsonb_build_object('TODOS', COALESCE(sum(n), 0)) || COALESCE(jsonb_object_agg(cliente_id::text, n), '{}'::jsonb)
    INTO v_online
  FROM (
    SELECT cliente_id, count(*) AS n FROM maquinas
    WHERE ativo AND NOT pendente_aprovacao AND status_agente = 'com_agente' AND ultimo_contato_em >= v_agora - interval '15 minutes'
    GROUP BY cliente_id
  ) t;
  INSERT INTO frota_amostras (agora, online) VALUES (v_agora, v_online);
  DELETE FROM frota_amostras WHERE agora < v_agora - make_interval(days => p_retencao_dias);
  RETURN jsonb_build_object('agora', v_agora, 'online', v_online);
END
$$;--> statement-breakpoint

-- The sample taken 14 to 16 minutes ago (the newest of that range), or null when there is none (the API restarted, a job failed).
CREATE FUNCTION frota_amostra_anterior() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object('agora', agora, 'online', online) FROM frota_amostras
  WHERE agora BETWEEN now() - interval '16 minutes' AND now() - interval '14 minutes'
  ORDER BY agora DESC LIMIT 1
$$;--> statement-breakpoint

CREATE FUNCTION frota_nomes_clientes(p_ids uuid[]) RETURNS TABLE (id uuid, razao_social text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT c.id, c.razao_social FROM clientes c WHERE c.id = ANY (p_ids)
$$;--> statement-breakpoint

-- True when this alert was already sent or simulated in the last hour (a failure does not count: it is tried again).
CREATE FUNCTION frota_alerta_recente(p_chave text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM alertas_da_frota
    WHERE chave = p_chave AND modo IN ('enviado', 'simulado') AND criado_em > now() - interval '1 hour'
  )
$$;--> statement-breakpoint

CREATE FUNCTION frota_alerta_registrar(p_chave text, p_tipo text, p_texto text, p_modo text, p_motivo text) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  INSERT INTO alertas_da_frota (chave, tipo, texto, modo, motivo_falha) VALUES (p_chave, p_tipo, p_texto, p_modo, p_motivo)
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION frota_amostra_registrar(integer), frota_amostra_anterior(), frota_nomes_clientes(uuid[]),
  frota_alerta_recente(text), frota_alerta_registrar(text, text, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION frota_amostra_registrar(integer), frota_amostra_anterior(), frota_nomes_clientes(uuid[]),
  frota_alerta_recente(text), frota_alerta_registrar(text, text, text, text, text) TO glpi_sistema;
