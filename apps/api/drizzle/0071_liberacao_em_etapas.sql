-- ==========================================================================================
-- Pilot release of the agent (docs/superpowers/specs/2026-12-03-liberacao-em-etapas-design.md; plan 2026-12-03-liberacao-em-etapas.md).
-- A published version offered only to chosen customers and machines, paused by itself when the machines that updated go silent.
--   * agente_pilotos / agente_piloto_alvos: state objects (like agente_distribuicao), changed ONLY by the functions below; every change is
--     audited. A target is a whole customer (maquina_id null: also the machines it gets later) or one machine of that customer.
--   * agente_distribuicao.pausa_automatica_em: the stable offer paused by itself (the stable version is NOT cleared).
-- Permission of everything: gerenciar_configuracoes, the same one that chooses the stable version. No permission is created or changed.
-- The functions that decide the offer follow in the second part of this file. No history table changes.
-- ==========================================================================================
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'agente_piloto_criado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'agente_piloto_pausado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'agente_piloto_retomado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'agente_piloto_promovido';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'agente_piloto_encerrado';--> statement-breakpoint

ALTER TABLE "agente_distribuicao" ADD COLUMN "pausa_automatica_em" timestamp with time zone;--> statement-breakpoint
GRANT SELECT (pausa_automatica_em) ON agente_distribuicao TO glpi_app;--> statement-breakpoint

CREATE TABLE "agente_pilotos" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "plataforma" text NOT NULL,
  "versao_id" uuid NOT NULL,
  "estado" text DEFAULT 'ativo' NOT NULL,
  "motivo" text,
  -- Only updates made after this moment count for the automatic pause (creation or the last resume).
  "medir_desde" timestamp with time zone DEFAULT now() NOT NULL,
  "criado_por_id" uuid,
  "criado_em" timestamp with time zone DEFAULT now() NOT NULL,
  "encerrado_em" timestamp with time zone,
  CONSTRAINT "agente_pilotos_versao_fk" FOREIGN KEY ("versao_id") REFERENCES "public"."agente_versoes"("id"),
  CONSTRAINT "agente_pilotos_usuario_fk" FOREIGN KEY ("criado_por_id") REFERENCES "public"."usuarios"("id"),
  CONSTRAINT "agente_pilotos_plataforma" CHECK ("plataforma" IN ('windows-amd64', 'windows-legado-amd64', 'windows-legado-386')),
  CONSTRAINT "agente_pilotos_estado" CHECK ("estado" IN ('ativo', 'pausado', 'encerrado', 'promovido')),
  CONSTRAINT "agente_pilotos_motivo" CHECK ("motivo" IS NULL OR char_length("motivo") <= 300)
);--> statement-breakpoint
-- One living pilot (active or paused) per platform.
CREATE UNIQUE INDEX "agente_pilotos_vivo_por_plataforma" ON "agente_pilotos" USING btree ("plataforma") WHERE "estado" IN ('ativo', 'pausado');--> statement-breakpoint

CREATE TABLE "agente_piloto_alvos" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "piloto_id" uuid NOT NULL,
  "cliente_id" uuid NOT NULL,
  -- null = the whole customer.
  "maquina_id" uuid,
  CONSTRAINT "agente_piloto_alvos_piloto_fk" FOREIGN KEY ("piloto_id") REFERENCES "public"."agente_pilotos"("id"),
  CONSTRAINT "agente_piloto_alvos_cliente_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id"),
  -- The machine always belongs to the customer of the same row (a null machine skips this check).
  CONSTRAINT "agente_piloto_alvos_maquina_fk" FOREIGN KEY ("maquina_id", "cliente_id") REFERENCES "public"."maquinas"("id", "cliente_id")
);--> statement-breakpoint
CREATE UNIQUE INDEX "agente_piloto_alvos_cliente" ON "agente_piloto_alvos" USING btree ("piloto_id", "cliente_id") WHERE "maquina_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "agente_piloto_alvos_maquina" ON "agente_piloto_alvos" USING btree ("piloto_id", "maquina_id") WHERE "maquina_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "agente_piloto_alvos_cliente_idx" ON "agente_piloto_alvos" USING btree ("cliente_id");--> statement-breakpoint

ALTER TABLE agente_pilotos ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE agente_piloto_alvos ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY agente_pilotos_ler ON agente_pilotos FOR SELECT
  USING (app_eh_equipe() AND app_tem_permissao('gerenciar_configuracoes'));--> statement-breakpoint
CREATE POLICY agente_piloto_alvos_ler ON agente_piloto_alvos FOR SELECT
  USING (app_eh_equipe() AND app_tem_permissao('gerenciar_configuracoes'));--> statement-breakpoint
-- Read only for the application; writing goes through the functions.
GRANT SELECT ON agente_pilotos, agente_piloto_alvos TO glpi_app;--> statement-breakpoint

-- Semantic versions as numbers (0.10.0 > 0.9.9). The versions in agente_versoes and agentes.versao already have this format.
CREATE FUNCTION agente_versao_maior(p_a text, p_b text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT (split_part(p_a, '.', 1)::int, split_part(p_a, '.', 2)::int, split_part(p_a, '.', 3)::int)
       > (split_part(p_b, '.', 1)::int, split_part(p_b, '.', 2)::int, split_part(p_b, '.', 3)::int)
$$;--> statement-breakpoint

-- ---------- The administrator creates a pilot ----------
CREATE FUNCTION agente_piloto_criar(p_plataforma text, p_versao_id uuid, p_alvos jsonb, p_motivo text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_versao text;
  v_estavel text;
  v_total integer;
  v_id uuid;
BEGIN
  IF NOT (app_eh_equipe() AND app_tem_permissao('gerenciar_configuracoes')) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT versao INTO v_versao FROM agente_versoes WHERE id = p_versao_id AND plataforma = p_plataforma;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'versao_inexistente' USING ERRCODE = '22023';
  END IF;
  IF p_motivo IS NULL OR char_length(btrim(p_motivo)) < 3 THEN
    RAISE EXCEPTION 'motivo_invalido' USING ERRCODE = '22023';
  END IF;
  IF p_alvos IS NULL OR jsonb_typeof(p_alvos) <> 'array' THEN
    RAISE EXCEPTION 'alvos_invalidos' USING ERRCODE = '22023';
  END IF;
  v_total := jsonb_array_length(p_alvos);
  IF v_total NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'alvos_invalidos' USING ERRCODE = '22023';
  END IF;
  -- A pilot that is not newer than the stable version is useless (the agent refuses a version that is not greater).
  SELECT av.versao INTO v_estavel
  FROM agente_distribuicao d JOIN agente_versoes av ON av.id = d.versao_estavel_id
  WHERE d.plataforma = p_plataforma;
  IF v_estavel IS NOT NULL AND NOT agente_versao_maior(v_versao, v_estavel) THEN
    RAISE EXCEPTION 'piloto_versao_nao_maior' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM agente_pilotos WHERE plataforma = p_plataforma AND estado IN ('ativo', 'pausado')) THEN
    RAISE EXCEPTION 'piloto_ja_existe' USING ERRCODE = '23505';
  END IF;
  INSERT INTO agente_pilotos (plataforma, versao_id, motivo, criado_por_id)
  VALUES (p_plataforma, p_versao_id, left(btrim(p_motivo), 300), app_usuario_id())
  RETURNING id INTO v_id;
  INSERT INTO agente_piloto_alvos (piloto_id, cliente_id, maquina_id)
  SELECT v_id, x."clienteId", x."maquinaId" FROM jsonb_to_recordset(p_alvos) AS x("clienteId" uuid, "maquinaId" uuid);
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, detalhes)
  VALUES (app_usuario_id(), 'agente_piloto_criado', 'agente_pilotos', v_id,
    -- The audit validator only accepts fixed keys, so the number of targets goes inside 'recurso'.
    jsonb_build_object('motivo', left(btrim(p_motivo), 300), 'recurso', p_plataforma || ' ' || v_versao || ' (' || v_total || ' alvos)'));
  RETURN v_id;
END
$$;--> statement-breakpoint

-- Shared by retomar, encerrar and promover: locks the pilot and checks the permission and the state.
CREATE FUNCTION agente_piloto_trancar(p_id uuid, p_estados text[]) RETURNS agente_pilotos
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  p agente_pilotos;
BEGIN
  IF NOT (app_eh_equipe() AND app_tem_permissao('gerenciar_configuracoes')) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO p FROM agente_pilotos WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'piloto_inexistente' USING ERRCODE = '22023';
  END IF;
  IF NOT (p.estado = ANY (p_estados)) THEN
    RAISE EXCEPTION 'piloto_estado_invalido' USING ERRCODE = '22023';
  END IF;
  RETURN p;
END
$$;--> statement-breakpoint

CREATE FUNCTION agente_piloto_retomar(p_id uuid, p_motivo text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  p agente_pilotos := agente_piloto_trancar(p_id, ARRAY['pausado']);
BEGIN
  UPDATE agente_pilotos SET estado = 'ativo', medir_desde = now() WHERE id = p.id;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, detalhes)
  VALUES (app_usuario_id(), 'agente_piloto_retomado', 'agente_pilotos', p.id, jsonb_build_object('motivo', left(coalesce(p_motivo, ''), 300)));
END
$$;--> statement-breakpoint

CREATE FUNCTION agente_piloto_encerrar(p_id uuid, p_motivo text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  p agente_pilotos := agente_piloto_trancar(p_id, ARRAY['ativo', 'pausado']);
BEGIN
  UPDATE agente_pilotos SET estado = 'encerrado', encerrado_em = now() WHERE id = p.id;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, detalhes)
  VALUES (app_usuario_id(), 'agente_piloto_encerrado', 'agente_pilotos', p.id, jsonb_build_object('motivo', left(coalesce(p_motivo, ''), 300)));
END
$$;--> statement-breakpoint

-- The version of the pilot becomes the stable one of the platform (and the pause mark of the stable offer is cleared).
CREATE FUNCTION agente_piloto_promover(p_id uuid, p_motivo text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  p agente_pilotos := agente_piloto_trancar(p_id, ARRAY['ativo']);
  v_versao text;
BEGIN
  SELECT versao INTO v_versao FROM agente_versoes WHERE id = p.versao_id;
  INSERT INTO agente_distribuicao (plataforma, versao_estavel_id, alterado_em, alterado_por_id, motivo, pausa_automatica_em)
  VALUES (p.plataforma, p.versao_id, now(), app_usuario_id(), left(coalesce(p_motivo, ''), 300), NULL)
  ON CONFLICT (plataforma) DO UPDATE
    SET versao_estavel_id = EXCLUDED.versao_estavel_id, alterado_em = now(), alterado_por_id = EXCLUDED.alterado_por_id,
        motivo = EXCLUDED.motivo, pausa_automatica_em = NULL;
  UPDATE agente_pilotos SET estado = 'promovido', encerrado_em = now() WHERE id = p.id;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, detalhes)
  VALUES (app_usuario_id(), 'agente_piloto_promovido', 'agente_pilotos', p.id,
    jsonb_build_object('motivo', left(coalesce(p_motivo, ''), 300), 'recurso', p.plataforma || ' ' || v_versao));
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, detalhes)
  VALUES (app_usuario_id(), 'agente_distribuicao_alterada', 'agente_distribuicao', p.versao_id,
    jsonb_build_object('motivo', left(coalesce(p_motivo, ''), 300), 'recurso', p.plataforma || ' ' || v_versao));
END
$$;--> statement-breakpoint

-- Choosing the stable version again (or another one) is also how an administrator resumes a stable offer that paused by itself.
CREATE OR REPLACE FUNCTION agente_distribuicao_definir(p_plataforma text, p_versao_id uuid, p_motivo text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_versao text;
BEGIN
  IF NOT (app_eh_equipe() AND app_tem_permissao('gerenciar_configuracoes')) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_versao_id IS NOT NULL THEN
    SELECT versao INTO v_versao FROM agente_versoes WHERE id = p_versao_id AND plataforma = p_plataforma;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'versao_inexistente' USING ERRCODE = '22023';
    END IF;
  END IF;
  INSERT INTO agente_distribuicao (plataforma, versao_estavel_id, alterado_em, alterado_por_id, motivo, pausa_automatica_em)
  VALUES (p_plataforma, p_versao_id, now(), app_usuario_id(), left(p_motivo, 300), NULL)
  ON CONFLICT (plataforma) DO UPDATE
    SET versao_estavel_id = EXCLUDED.versao_estavel_id, alterado_em = now(),
        alterado_por_id = EXCLUDED.alterado_por_id, motivo = EXCLUDED.motivo, pausa_automatica_em = NULL;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, detalhes)
  VALUES (app_usuario_id(), 'agente_distribuicao_alterada', 'agente_distribuicao', p_versao_id,
    jsonb_build_object('motivo', left(p_motivo, 300), 'recurso', p_plataforma || ' ' || coalesce(v_versao, 'pausada')));
END
$$;--> statement-breakpoint

-- ---------- Who can call what ----------
REVOKE ALL ON FUNCTION agente_versao_maior(text, text), agente_piloto_criar(text, uuid, jsonb, text), agente_piloto_trancar(uuid, text[]),
  agente_piloto_retomar(uuid, text), agente_piloto_encerrar(uuid, text), agente_piloto_promover(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION agente_versao_maior(text, text), agente_piloto_criar(text, uuid, jsonb, text),
  agente_piloto_retomar(uuid, text), agente_piloto_encerrar(uuid, text), agente_piloto_promover(uuid, text) TO glpi_app;
--> statement-breakpoint

-- ==========================================================================================
-- Part 2: what the agent is offered. ONE place decides (agente_versao_para) and the three functions of the agent use it.
--   1. a machine that is a target of an ACTIVE pilot gets the pilot version; of a PAUSED pilot, nothing (not even the stable one);
--   2. everybody else gets the stable version, unless its offer paused by itself (pausa_automatica_em);
--   3. a version that is not greater than the one the machine has is never offered (the agent refuses it with "versao_nao_maior" and
--      would record a "recusada" every time).
-- A null row means "nothing to offer".
-- ==========================================================================================
CREATE FUNCTION agente_versao_para(a agentes) RETURNS agente_versoes
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v agente_versoes;
  v_piloto agente_pilotos;
BEGIN
  SELECT p.* INTO v_piloto
  FROM agente_pilotos p
  WHERE p.plataforma = a.plataforma AND p.estado IN ('ativo', 'pausado')
    AND EXISTS (
      SELECT 1 FROM agente_piloto_alvos t
      WHERE t.piloto_id = p.id AND t.cliente_id = a.cliente_id AND (t.maquina_id IS NULL OR t.maquina_id = a.maquina_id)
    );
  IF FOUND THEN
    IF v_piloto.estado = 'pausado' THEN
      RETURN NULL;
    END IF;
    SELECT * INTO v FROM agente_versoes WHERE id = v_piloto.versao_id;
  ELSE
    SELECT av.* INTO v
    FROM agente_distribuicao d JOIN agente_versoes av ON av.id = d.versao_estavel_id
    WHERE d.plataforma = a.plataforma AND d.pausa_automatica_em IS NULL;
  END IF;
  IF v.id IS NULL OR NOT agente_versao_maior(v.versao, a.versao) THEN
    RETURN NULL;
  END IF;
  RETURN v;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION agente_atualizacao_oferta(p_token_hash text, p_impressao text, p_plataforma text)
RETURNS TABLE (estado text, manifesto text, assinatura text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
  v agente_versoes;
BEGIN
  IF a.id IS NULL THEN
    RETURN QUERY SELECT 'nao_autorizado'::text, NULL::text, NULL::text;
    RETURN;
  END IF;
  -- Another platform than the one of this agent: nothing to offer (never the file of a different build).
  IF p_plataforma IS DISTINCT FROM a.plataforma THEN
    RETURN QUERY SELECT 'nenhuma'::text, NULL::text, NULL::text;
    RETURN;
  END IF;
  v := agente_versao_para(a);
  IF v.id IS NULL THEN
    RETURN QUERY SELECT 'nenhuma'::text, NULL::text, NULL::text;
    RETURN;
  END IF;
  RETURN QUERY SELECT 'oferta'::text, v.manifesto, v.assinatura;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION agente_atualizacao_arquivo(p_token_hash text, p_impressao text, p_plataforma text, p_versao text)
RETURNS TABLE (estado text, conteudo bytea)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
  v agente_versoes;
  v_conteudo bytea;
BEGIN
  IF a.id IS NULL THEN
    RETURN QUERY SELECT 'nao_autorizado'::text, NULL::bytea;
    RETURN;
  END IF;
  IF p_plataforma IS DISTINCT FROM a.plataforma THEN
    RETURN QUERY SELECT 'nao_encontrado'::text, NULL::bytea;
    RETURN;
  END IF;
  -- Only the file of the version that is OFFERED to this machine, never any other (the offer and the file always agree).
  v := agente_versao_para(a);
  IF v.id IS NULL OR v.versao IS DISTINCT FROM p_versao THEN
    RETURN QUERY SELECT 'nao_encontrado'::text, NULL::bytea;
    RETURN;
  END IF;
  SELECT ar.conteudo INTO v_conteudo FROM agente_arquivos ar WHERE ar.versao_id = v.id;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'nao_encontrado'::text, NULL::bytea;
    RETURN;
  END IF;
  RETURN QUERY SELECT 'ok'::text, v_conteudo;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION agente_dica_de_atualizacao(p_token_hash text, p_impressao text, p_versao_do_agente text)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
  v agente_versoes;
BEGIN
  IF a.id IS NULL THEN
    RETURN NULL;
  END IF;
  v := agente_versao_para(a);
  IF v.id IS NULL OR v.versao = p_versao_do_agente THEN
    RETURN NULL;
  END IF;
  RETURN v.versao;
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION agente_versao_para(agentes) FROM PUBLIC;
--> statement-breakpoint

-- ==========================================================================================
-- Part 3: the automatic pause (design 2026-12-03). Called every minute by the scheduled jobs (glpi_sistema only). Of the machines that
-- moved to the offered version in the last 60 minutes (and after the pilot was created or resumed; or after the stable version was
-- chosen), if 2 or more AND 30% or more have no heartbeat for 20 minutes (or never had one), the offer is paused: the pilot becomes
-- 'pausado' or the stable offer gets pausa_automatica_em. It ONLY pauses: nothing is undone, removed or downgraded, and the stable
-- version is kept. Returns one row per NEW pause, so the job tells the Telegram once.
-- ==========================================================================================
CREATE FUNCTION agente_liberacao_conferir() RETURNS TABLE (
  tipo text, referencia_id uuid, plataforma text, versao text, atualizaram integer, sem_sinal integer
)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  -- The numbers of the rule. Changing them is a decision of the David (docs/superpowers/specs/2026-12-03-liberacao-em-etapas-design.md).
  c_janela constant interval := interval '60 minutes';
  c_silencio constant interval := interval '20 minutes';
  c_min_maquinas constant integer := 2;
  c_min_percentual constant integer := 30;
  r record;
  v_atualizaram integer;
  v_sem integer;
BEGIN
  FOR r IN
    SELECT p.id, p.plataforma AS plat, p.medir_desde AS desde, av.versao AS ver
    FROM agente_pilotos p JOIN agente_versoes av ON av.id = p.versao_id
    WHERE p.estado = 'ativo'
  LOOP
    SELECT count(*)::integer, (count(*) FILTER (WHERE m.ultimo_contato_em IS NULL OR m.ultimo_contato_em < now() - c_silencio))::integer
      INTO v_atualizaram, v_sem
    FROM (
      SELECT DISTINCT u.maquina_id
      FROM agente_atualizacoes u JOIN agentes ag ON ag.id = u.agente_id AND ag.revogado_em IS NULL
      WHERE u.resultado = 'aplicada' AND u.versao_alvo = r.ver AND ag.plataforma = r.plat
        AND u.ocorrida_em >= greatest(now() - c_janela, r.desde)
        AND EXISTS (
          SELECT 1 FROM agente_piloto_alvos t
          WHERE t.piloto_id = r.id AND t.cliente_id = u.cliente_id AND (t.maquina_id IS NULL OR t.maquina_id = u.maquina_id)
        )
    ) x JOIN maquinas m ON m.id = x.maquina_id AND m.ativo;
    IF v_sem >= c_min_maquinas AND v_sem * 100 >= c_min_percentual * v_atualizaram THEN
      UPDATE agente_pilotos SET estado = 'pausado' WHERE id = r.id;
      INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, detalhes)
      VALUES (NULL, 'agente_piloto_pausado', 'agente_pilotos', r.id,
        jsonb_build_object('motivo', 'pausa_automatica',
          'recurso', r.plat || ' ' || r.ver || ' (' || v_sem || ' de ' || v_atualizaram || ' sem sinal)'));
      tipo := 'piloto'; referencia_id := r.id; plataforma := r.plat; versao := r.ver; atualizaram := v_atualizaram; sem_sinal := v_sem;
      RETURN NEXT;
    END IF;
  END LOOP;

  FOR r IN
    SELECT d.plataforma AS plat, d.alterado_em AS desde, av.id AS vid, av.versao AS ver
    FROM agente_distribuicao d JOIN agente_versoes av ON av.id = d.versao_estavel_id
    WHERE d.pausa_automatica_em IS NULL
  LOOP
    SELECT count(*)::integer, (count(*) FILTER (WHERE m.ultimo_contato_em IS NULL OR m.ultimo_contato_em < now() - c_silencio))::integer
      INTO v_atualizaram, v_sem
    FROM (
      SELECT DISTINCT u.maquina_id
      FROM agente_atualizacoes u JOIN agentes ag ON ag.id = u.agente_id AND ag.revogado_em IS NULL
      WHERE u.resultado = 'aplicada' AND u.versao_alvo = r.ver AND ag.plataforma = r.plat
        AND u.ocorrida_em >= greatest(now() - c_janela, r.desde)
    ) x JOIN maquinas m ON m.id = x.maquina_id AND m.ativo;
    IF v_sem >= c_min_maquinas AND v_sem * 100 >= c_min_percentual * v_atualizaram THEN
      UPDATE agente_distribuicao SET pausa_automatica_em = now() WHERE plataforma = r.plat;
      INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, detalhes)
      VALUES (NULL, 'agente_distribuicao_alterada', 'agente_distribuicao', r.vid,
        jsonb_build_object('motivo', 'pausa_automatica',
          'recurso', r.plat || ' ' || r.ver || ' pausada (' || v_sem || ' de ' || v_atualizaram || ' sem sinal)'));
      tipo := 'estavel'; referencia_id := r.vid; plataforma := r.plat; versao := r.ver; atualizaram := v_atualizaram; sem_sinal := v_sem;
      RETURN NEXT;
    END IF;
  END LOOP;
END
$$;--> statement-breakpoint

-- The notice of a pause goes to the same table of fleet alerts: it accepts the new type and key.
ALTER TABLE alertas_da_frota DROP CONSTRAINT alertas_da_frota_tipo;--> statement-breakpoint
ALTER TABLE alertas_da_frota ADD CONSTRAINT alertas_da_frota_tipo CHECK (tipo IN ('geral', 'cliente', 'liberacao'));--> statement-breakpoint
ALTER TABLE alertas_da_frota DROP CONSTRAINT alertas_da_frota_chave;--> statement-breakpoint
ALTER TABLE alertas_da_frota ADD CONSTRAINT alertas_da_frota_chave CHECK (chave ~ '^(geral|cliente:[0-9a-f-]{36}|liberacao:[0-9a-f-]{36})$');--> statement-breakpoint

REVOKE ALL ON FUNCTION agente_liberacao_conferir() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION agente_liberacao_conferir() TO glpi_sistema;
