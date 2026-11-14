-- ==========================================================================================
-- Scheduled and repeated actions (David, 2026-11-14; docs/superpowers/specs/2026-11-14-agendar-acoes-design.md): the server asks for
-- an action (only the reading and repair ones that already go in a batch) on the machines of a customer at a time of the day, the week
-- or the month, by the SAME rules the team uses on the screen (it calls acao_remota_pedir in the name of the person who created the
-- schedule, so the permission, the portfolio, the "actions on" switch, one action at a time and the hourly limit all apply again).
-- Nothing here reaches the agent: the actions are the ordinary ones. The history (occurrences, one row per machine, closings) is insert-only.
-- ==========================================================================================
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'agendamento_criado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'agendamento_alterado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'agendamento_apagado';--> statement-breakpoint

CREATE TABLE "agendamentos" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "cliente_id" uuid NOT NULL,
  "nome" text,
  "acao" text NOT NULL,
  "alvo" text NOT NULL,
  "repeticao" text NOT NULL,
  "hora" time NOT NULL,
  "data_inicial" date,
  "dia_da_semana" smallint,
  "dia_do_mes" smallint,
  "janela_horas" smallint NOT NULL DEFAULT 8,
  -- The user's switch: false = paused. A schedule with no next occurrence ("uma vez" that already ran) is finished, not paused.
  "ativo" boolean NOT NULL DEFAULT true,
  "proxima_em" timestamp with time zone,
  "criado_por_id" uuid NOT NULL,
  "criado_em" timestamp with time zone DEFAULT now() NOT NULL,
  "apagado_em" timestamp with time zone,
  CONSTRAINT "agendamentos_id_cliente_unico" UNIQUE ("id", "cliente_id"),
  CONSTRAINT "agendamentos_cliente_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id"),
  CONSTRAINT "agendamentos_criado_por_fk" FOREIGN KEY ("criado_por_id") REFERENCES "public"."usuarios"("id"),
  CONSTRAINT "agendamentos_acao" CHECK ("acao" IN ('gerar_nfo', 'correcao_rapida', 'correcao_profunda', 'windows_update_buscar', 'medir_temperatura')),
  CONSTRAINT "agendamentos_alvo" CHECK ("alvo" IN ('todas', 'selecionadas')),
  CONSTRAINT "agendamentos_repeticao" CHECK ("repeticao" IN ('uma_vez', 'diaria', 'semanal', 'mensal')),
  CONSTRAINT "agendamentos_janela" CHECK ("janela_horas" BETWEEN 1 AND 12),
  CONSTRAINT "agendamentos_nome" CHECK ("nome" IS NULL OR char_length("nome") BETWEEN 1 AND 100),
  CONSTRAINT "agendamentos_dia_da_semana" CHECK ("dia_da_semana" IS NULL OR "dia_da_semana" BETWEEN 0 AND 6),
  CONSTRAINT "agendamentos_dia_do_mes" CHECK ("dia_do_mes" IS NULL OR "dia_do_mes" BETWEEN 1 AND 28),
  CONSTRAINT "agendamentos_campos_da_repeticao" CHECK (
    ("repeticao" = 'uma_vez') = ("data_inicial" IS NOT NULL)
    AND ("repeticao" = 'semanal') = ("dia_da_semana" IS NOT NULL)
    AND ("repeticao" = 'mensal') = ("dia_do_mes" IS NOT NULL)
  )
);--> statement-breakpoint
CREATE INDEX "agendamentos_cliente_idx" ON "agendamentos" USING btree ("cliente_id");--> statement-breakpoint
CREATE INDEX "agendamentos_vencimento_idx" ON "agendamentos" USING btree ("proxima_em") WHERE "ativo" AND "apagado_em" IS NULL;--> statement-breakpoint

-- The fixed list of machines of a schedule that asked for "só as escolhidas".
CREATE TABLE "agendamento_maquinas" (
  "agendamento_id" uuid NOT NULL,
  "maquina_id" uuid NOT NULL,
  "cliente_id" uuid NOT NULL,
  CONSTRAINT "agendamento_maquinas_pk" PRIMARY KEY ("agendamento_id", "maquina_id"),
  CONSTRAINT "agendamento_maquinas_agendamento_fk" FOREIGN KEY ("agendamento_id", "cliente_id") REFERENCES "public"."agendamentos"("id", "cliente_id"),
  CONSTRAINT "agendamento_maquinas_maquina_fk" FOREIGN KEY ("maquina_id", "cliente_id") REFERENCES "public"."maquinas"("id", "cliente_id")
);--> statement-breakpoint

-- History (insert-only): the window that opened, one row per machine, and the closing of the window.
CREATE TABLE "agendamento_ocorrencias" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "agendamento_id" uuid NOT NULL,
  "cliente_id" uuid NOT NULL,
  "prevista_em" timestamp with time zone NOT NULL,
  "fecha_em" timestamp with time zone NOT NULL,
  "criado_em" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "agendamento_ocorrencias_id_cliente_unico" UNIQUE ("id", "cliente_id"),
  CONSTRAINT "agendamento_ocorrencias_unica" UNIQUE ("agendamento_id", "prevista_em"),
  CONSTRAINT "agendamento_ocorrencias_agendamento_fk" FOREIGN KEY ("agendamento_id", "cliente_id") REFERENCES "public"."agendamentos"("id", "cliente_id")
);--> statement-breakpoint
CREATE INDEX "agendamento_ocorrencias_abertas_idx" ON "agendamento_ocorrencias" USING btree ("fecha_em");--> statement-breakpoint

CREATE TABLE "agendamento_execucoes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "ocorrencia_id" uuid NOT NULL,
  "maquina_id" uuid NOT NULL,
  "cliente_id" uuid NOT NULL,
  -- pedida: the action exists (its own row says how it ended); recusada: the rules said no for good; pulada: it did not run in the window.
  "resultado" text NOT NULL,
  "motivo" text,
  "acao_id" uuid,
  "criado_em" timestamp with time zone DEFAULT now() NOT NULL,
  -- One row per machine and occurrence: the same occurrence never asks the same machine twice.
  CONSTRAINT "agendamento_execucoes_unica" UNIQUE ("ocorrencia_id", "maquina_id"),
  CONSTRAINT "agendamento_execucoes_ocorrencia_fk" FOREIGN KEY ("ocorrencia_id", "cliente_id") REFERENCES "public"."agendamento_ocorrencias"("id", "cliente_id"),
  CONSTRAINT "agendamento_execucoes_maquina_fk" FOREIGN KEY ("maquina_id", "cliente_id") REFERENCES "public"."maquinas"("id", "cliente_id"),
  CONSTRAINT "agendamento_execucoes_acao_fk" FOREIGN KEY ("acao_id") REFERENCES "public"."acoes_remotas"("id"),
  CONSTRAINT "agendamento_execucoes_resultado" CHECK ("resultado" IN ('pedida', 'recusada', 'pulada')),
  CONSTRAINT "agendamento_execucoes_acao_da_pedida" CHECK (("resultado" = 'pedida') = ("acao_id" IS NOT NULL)),
  CONSTRAINT "agendamento_execucoes_motivo" CHECK ("motivo" IS NULL OR "motivo" ~ '^[a-z_]{1,40}$')
);--> statement-breakpoint
CREATE INDEX "agendamento_execucoes_maquina_idx" ON "agendamento_execucoes" USING btree ("maquina_id");--> statement-breakpoint

CREATE TABLE "agendamento_fechamentos" (
  "ocorrencia_id" uuid PRIMARY KEY NOT NULL,
  "cliente_id" uuid NOT NULL,
  "criado_em" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "agendamento_fechamentos_ocorrencia_fk" FOREIGN KEY ("ocorrencia_id", "cliente_id") REFERENCES "public"."agendamento_ocorrencias"("id", "cliente_id")
);--> statement-breakpoint

-- ---------- Row level security: the team reads inside the portfolio; nobody writes through the tables ----------
ALTER TABLE agendamentos ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY agendamentos_ler ON agendamentos FOR SELECT
  USING (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
ALTER TABLE agendamento_maquinas ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY agendamento_maquinas_ler ON agendamento_maquinas FOR SELECT
  USING (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
ALTER TABLE agendamento_ocorrencias ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY agendamento_ocorrencias_ler ON agendamento_ocorrencias FOR SELECT
  USING (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
ALTER TABLE agendamento_execucoes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY agendamento_execucoes_ler ON agendamento_execucoes FOR SELECT
  USING (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
ALTER TABLE agendamento_fechamentos ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY agendamento_fechamentos_ler ON agendamento_fechamentos FOR SELECT
  USING (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
GRANT SELECT ON agendamentos, agendamento_maquinas, agendamento_ocorrencias, agendamento_execucoes, agendamento_fechamentos TO glpi_app;--> statement-breakpoint

-- ---------- The next occurrence: the first local time (America/Sao_Paulo) strictly after `p_apos` ----------
-- "uma vez" has one only (NULL once it is past); the day of the month goes only to 28, so every month has it; Sunday is 0.
CREATE FUNCTION agendamento_proxima(p_repeticao text, p_hora text, p_data date, p_dia_semana integer, p_dia_mes integer, p_apos timestamptz)
RETURNS timestamptz
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp
AS $$
DECLARE
  v_hora time := p_hora::time;
  v_dia date := (p_apos AT TIME ZONE 'America/Sao_Paulo')::date;
  v_mes date := date_trunc('month', p_apos AT TIME ZONE 'America/Sao_Paulo')::date;
  v_candidato timestamptz;
  i integer;
BEGIN
  IF p_repeticao = 'uma_vez' THEN
    v_candidato := (p_data + v_hora) AT TIME ZONE 'America/Sao_Paulo';
    RETURN CASE WHEN v_candidato > p_apos THEN v_candidato END;
  ELSIF p_repeticao = 'diaria' THEN
    FOR i IN 0..2 LOOP
      v_candidato := ((v_dia + i) + v_hora) AT TIME ZONE 'America/Sao_Paulo';
      IF v_candidato > p_apos THEN RETURN v_candidato; END IF;
    END LOOP;
  ELSIF p_repeticao = 'semanal' THEN
    FOR i IN 0..8 LOOP
      IF extract(dow FROM (v_dia + i)) = p_dia_semana THEN
        v_candidato := ((v_dia + i) + v_hora) AT TIME ZONE 'America/Sao_Paulo';
        IF v_candidato > p_apos THEN RETURN v_candidato; END IF;
      END IF;
    END LOOP;
  ELSIF p_repeticao = 'mensal' THEN
    FOR i IN 0..2 LOOP
      v_candidato := (((v_mes + make_interval(months => i))::date + (p_dia_mes - 1)) + v_hora) AT TIME ZONE 'America/Sao_Paulo';
      IF v_candidato > p_apos THEN RETURN v_candidato; END IF;
    END LOOP;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint

-- ---------- Creating, pausing and deleting (the application role, in the context of the user) ----------
CREATE FUNCTION agendamento_criar(
  p_cliente uuid, p_nome text, p_acao text, p_alvo text, p_maquinas uuid[], p_repeticao text, p_hora text,
  p_data date, p_dia_semana integer, p_dia_mes integer, p_janela integer
) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_proxima timestamptz;
  v_nome text := nullif(btrim(p_nome), '');
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('executar_acoes_remotas') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_cliente IS NULL OR p_cliente NOT IN (SELECT app_clientes_visiveis()) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_acao IS NULL OR p_acao NOT IN ('gerar_nfo', 'correcao_rapida', 'correcao_profunda', 'windows_update_buscar', 'medir_temperatura')
     OR p_alvo IS NULL OR p_alvo NOT IN ('todas', 'selecionadas')
     OR p_repeticao IS NULL OR p_repeticao NOT IN ('uma_vez', 'diaria', 'semanal', 'mensal')
     OR p_hora IS NULL OR p_hora !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     OR p_janela IS NULL OR p_janela NOT BETWEEN 1 AND 12
     OR (v_nome IS NOT NULL AND char_length(v_nome) > 100)
     OR ((p_repeticao = 'uma_vez') <> (p_data IS NOT NULL))
     OR ((p_repeticao = 'semanal') <> (p_dia_semana IS NOT NULL))
     OR ((p_repeticao = 'mensal') <> (p_dia_mes IS NOT NULL))
     OR (p_dia_semana IS NOT NULL AND p_dia_semana NOT BETWEEN 0 AND 6)
     OR (p_dia_mes IS NOT NULL AND p_dia_mes NOT BETWEEN 1 AND 28)
     OR ((p_alvo = 'selecionadas') <> (p_maquinas IS NOT NULL)) THEN
    RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
  END IF;
  IF p_alvo = 'selecionadas' THEN
    IF cardinality(p_maquinas) NOT BETWEEN 1 AND 100
       OR (SELECT count(DISTINCT x) FROM unnest(p_maquinas) x) <> cardinality(p_maquinas) THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
    IF (SELECT count(*) FROM maquinas WHERE id = ANY (p_maquinas) AND cliente_id = p_cliente) <> cardinality(p_maquinas) THEN
      RAISE EXCEPTION 'maquina_de_outro_cliente';
    END IF;
  END IF;
  IF (SELECT count(*) FROM agendamentos WHERE cliente_id = p_cliente AND apagado_em IS NULL) >= 30 THEN
    RAISE EXCEPTION 'muitos_agendamentos';
  END IF;
  v_proxima := agendamento_proxima(p_repeticao, p_hora, p_data, p_dia_semana, p_dia_mes, now());
  IF v_proxima IS NULL THEN
    RAISE EXCEPTION 'no_passado';
  END IF;
  INSERT INTO agendamentos (cliente_id, nome, acao, alvo, repeticao, hora, data_inicial, dia_da_semana, dia_do_mes, janela_horas, proxima_em, criado_por_id)
  VALUES (p_cliente, v_nome, p_acao, p_alvo, p_repeticao, p_hora::time, p_data, p_dia_semana, p_dia_mes, p_janela, v_proxima, app_usuario_id())
  RETURNING id INTO v_id;
  IF p_alvo = 'selecionadas' THEN
    INSERT INTO agendamento_maquinas (agendamento_id, maquina_id, cliente_id)
    SELECT v_id, x, p_cliente FROM unnest(p_maquinas) x;
  END IF;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'agendamento_criado', 'agendamentos', v_id, p_cliente);
  RETURN v_id;
END
$$;--> statement-breakpoint

-- Pause (false) or resume (true). Resuming looks for the next occurrence from now on; "uma vez" that is already past cannot resume.
CREATE FUNCTION agendamento_pausar(p_id uuid, p_ativo boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agendamentos;
  v_proxima timestamptz;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('executar_acoes_remotas') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO a FROM agendamentos
    WHERE id = p_id AND apagado_em IS NULL AND cliente_id IN (SELECT app_clientes_visiveis()) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'nao_encontrado';
  END IF;
  IF p_ativo THEN
    v_proxima := agendamento_proxima(a.repeticao, to_char(a.hora, 'HH24:MI'), a.data_inicial, a.dia_da_semana, a.dia_do_mes, now());
    IF v_proxima IS NULL THEN
      RAISE EXCEPTION 'no_passado';
    END IF;
    UPDATE agendamentos SET ativo = true, proxima_em = v_proxima WHERE id = a.id;
  ELSE
    UPDATE agendamentos SET ativo = false WHERE id = a.id;
  END IF;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'agendamento_alterado', 'agendamentos', a.id, a.cliente_id);
END
$$;--> statement-breakpoint

-- Deleting keeps the row (and all the history) hidden by `apagado_em`; it never comes back.
CREATE FUNCTION agendamento_apagar(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agendamentos;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('executar_acoes_remotas') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO a FROM agendamentos
    WHERE id = p_id AND apagado_em IS NULL AND cliente_id IN (SELECT app_clientes_visiveis()) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'nao_encontrado';
  END IF;
  UPDATE agendamentos SET ativo = false, apagado_em = now() WHERE id = a.id;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'agendamento_apagado', 'agendamentos', a.id, a.cliente_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION agendamento_proxima(text, text, date, integer, integer, timestamptz),
  agendamento_criar(uuid, text, text, text, uuid[], text, text, date, integer, integer, integer),
  agendamento_pausar(uuid, boolean), agendamento_apagar(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION agendamento_proxima(text, text, date, integer, integer, timestamptz),
  agendamento_criar(uuid, text, text, text, uuid[], text, text, date, integer, integer, integer),
  agendamento_pausar(uuid, boolean), agendamento_apagar(uuid) TO glpi_app;--> statement-breakpoint

-- ---------- The machines a schedule may ask: of its customer, active, approved, with a regular (not legacy) agent ----------
CREATE FUNCTION agendamento_alvo(p_agendamento uuid) RETURNS TABLE (o_maquina uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT mq.id FROM agendamentos a
    JOIN maquinas mq ON mq.cliente_id = a.cliente_id
   WHERE a.id = p_agendamento AND mq.ativo AND NOT mq.pendente_aprovacao
     AND (a.alvo = 'todas' OR EXISTS (SELECT 1 FROM agendamento_maquinas am WHERE am.agendamento_id = a.id AND am.maquina_id = mq.id))
     AND EXISTS (SELECT 1 FROM agentes ag WHERE ag.maquina_id = mq.id AND ag.revogado_em IS NULL AND ag.plataforma NOT LIKE 'windows-legado-%')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION agendamento_alvo(uuid) FROM PUBLIC;--> statement-breakpoint

-- ---------- The minute job (the system role) ----------
-- 1) Opens the occurrence that is due (once) and sets the next one; "uma vez" ends with no next occurrence.
CREATE FUNCTION agendamentos_abrir() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agendamentos;
  v_proxima timestamptz;
  v_linhas integer;
  v_abertas integer := 0;
BEGIN
  FOR a IN SELECT * FROM agendamentos WHERE ativo AND apagado_em IS NULL AND proxima_em <= now() ORDER BY proxima_em FOR UPDATE SKIP LOCKED LOOP
    INSERT INTO agendamento_ocorrencias (agendamento_id, cliente_id, prevista_em, fecha_em)
    VALUES (a.id, a.cliente_id, a.proxima_em, a.proxima_em + make_interval(hours => a.janela_horas))
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_linhas = ROW_COUNT;
    v_abertas := v_abertas + v_linhas;
    v_proxima := agendamento_proxima(a.repeticao, to_char(a.hora, 'HH24:MI'), a.data_inicial, a.dia_da_semana, a.dia_do_mes, now());
    UPDATE agendamentos SET proxima_em = v_proxima WHERE id = a.id;
  END LOOP;
  RETURN v_abertas;
END
$$;--> statement-breakpoint

-- 2) Asks the action on up to `p_limite` machines per open occurrence that are online and did not run yet, in the name of the person who
-- created the schedule. A machine that is off, busy or over the hourly limit is simply tried again at the next minute; a refusal for good is
-- recorded once and not repeated.
CREATE FUNCTION agendamentos_pedir(p_limite integer DEFAULT 5) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  o record;
  m record;
  v_acao uuid;
  v_erro text;
  v_feitos integer := 0;
BEGIN
  FOR o IN
    SELECT oc.id AS ocorrencia_id, a.id AS agendamento_id, a.cliente_id, a.acao, a.criado_por_id
      FROM agendamento_ocorrencias oc
      JOIN agendamentos a ON a.id = oc.agendamento_id
     WHERE a.ativo AND a.apagado_em IS NULL AND oc.fecha_em > now()
       AND NOT EXISTS (SELECT 1 FROM agendamento_fechamentos f WHERE f.ocorrencia_id = oc.id)
     ORDER BY oc.prevista_em
  LOOP
    FOR m IN
      SELECT mq.id FROM maquinas mq
       WHERE mq.id IN (SELECT o_maquina FROM agendamento_alvo(o.agendamento_id))
         AND mq.status_agente = 'com_agente' AND mq.ultimo_contato_em IS NOT NULL AND mq.ultimo_contato_em > now() - interval '14 minutes'
         AND NOT EXISTS (SELECT 1 FROM agendamento_execucoes e WHERE e.ocorrencia_id = o.ocorrencia_id AND e.maquina_id = mq.id)
       ORDER BY mq.nome, mq.id
       LIMIT greatest(p_limite, 0)
    LOOP
      BEGIN
        PERFORM set_config('app.usuario_id', o.criado_por_id::text, true);
        v_acao := acao_remota_pedir(m.id, o.acao, NULL);
        INSERT INTO agendamento_execucoes (ocorrencia_id, maquina_id, cliente_id, resultado, acao_id)
        VALUES (o.ocorrencia_id, m.id, o.cliente_id, 'pedida', v_acao);
        v_feitos := v_feitos + 1;
      EXCEPTION WHEN OTHERS THEN
        v_erro := SQLERRM;
        IF v_erro NOT IN ('maquina_offline', 'acao_em_andamento', 'muitas_acoes') THEN
          INSERT INTO agendamento_execucoes (ocorrencia_id, maquina_id, cliente_id, resultado, motivo)
          VALUES (o.ocorrencia_id, m.id, o.cliente_id, 'recusada',
                  CASE WHEN v_erro IN ('sem_permissao', 'acoes_desligadas', 'maquina_indisponivel', 'agente_legado', 'acao_invalida') THEN v_erro ELSE 'erro' END);
          v_feitos := v_feitos + 1;
        END IF;
      END;
    END LOOP;
  END LOOP;
  PERFORM set_config('app.usuario_id', '', true);
  RETURN v_feitos;
END
$$;--> statement-breakpoint

-- 3) Closes the windows that ended: the machines that never ran are recorded as "pulada" (one row each), then the closing is recorded.
CREATE FUNCTION agendamentos_fechar() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  o record;
  v_fechadas integer := 0;
BEGIN
  FOR o IN
    SELECT oc.id, oc.agendamento_id, oc.cliente_id, a.ativo, a.apagado_em
      FROM agendamento_ocorrencias oc
      JOIN agendamentos a ON a.id = oc.agendamento_id
     WHERE oc.fecha_em <= now()
       AND NOT EXISTS (SELECT 1 FROM agendamento_fechamentos f WHERE f.ocorrencia_id = oc.id)
     ORDER BY oc.fecha_em
  LOOP
    IF o.apagado_em IS NULL THEN
      INSERT INTO agendamento_execucoes (ocorrencia_id, maquina_id, cliente_id, resultado, motivo)
      SELECT o.id, t.o_maquina, o.cliente_id, 'pulada', CASE WHEN o.ativo THEN 'desligada' ELSE 'pausado' END
        FROM agendamento_alvo(o.agendamento_id) t
       WHERE NOT EXISTS (SELECT 1 FROM agendamento_execucoes e WHERE e.ocorrencia_id = o.id AND e.maquina_id = t.o_maquina)
      ON CONFLICT DO NOTHING;
    END IF;
    INSERT INTO agendamento_fechamentos (ocorrencia_id, cliente_id) VALUES (o.id, o.cliente_id);
    v_fechadas := v_fechadas + 1;
  END LOOP;
  RETURN v_fechadas;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION agendamentos_abrir(), agendamentos_pedir(integer), agendamentos_fechar() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION agendamentos_abrir(), agendamentos_pedir(integer), agendamentos_fechar() TO glpi_sistema;
