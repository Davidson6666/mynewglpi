ALTER TYPE "public"."acao_auditoria" ADD VALUE 'agente_codigo_gerado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'agente_codigo_revogado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'agente_registrado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'agente_revogado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'agente_clone_detectado';--> statement-breakpoint
ALTER TYPE "public"."status_agente" ADD VALUE 'com_agente';--> statement-breakpoint
CREATE TABLE "agentes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"maquina_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"impressao_hash" text NOT NULL,
	"versao" text NOT NULL,
	"registrado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"revogado_em" timestamp with time zone,
	"motivo_revogacao" text,
	"revogado_por_id" uuid,
	CONSTRAINT "agentes_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "agentes_token_hash_formato" CHECK ("agentes"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "agentes_impressao_formato" CHECK ("agentes"."impressao_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "agentes_revogacao" CHECK (("agentes"."revogado_em" is null) = ("agentes"."motivo_revogacao" is null) and ("agentes"."motivo_revogacao" is null or "agentes"."motivo_revogacao" in ('equipe', 'clone', 'substituido')))
);
--> statement-breakpoint
CREATE TABLE "codigos_registro" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"maquina_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"codigo_hash" text NOT NULL,
	"gerado_por_id" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"expira_em" timestamp with time zone NOT NULL,
	"usado_em" timestamp with time zone,
	"revogado_em" timestamp with time zone,
	CONSTRAINT "codigos_registro_codigo_hash_unique" UNIQUE("codigo_hash"),
	CONSTRAINT "codigos_registro_hash_formato" CHECK ("codigos_registro"."codigo_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "codigos_registro_validade" CHECK ("codigos_registro"."expira_em" > "codigos_registro"."criado_em")
);
--> statement-breakpoint
CREATE TABLE "inventario_snapshot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"maquina_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"agente_id" uuid NOT NULL,
	"chave_envio" uuid NOT NULL,
	"dados" jsonb NOT NULL,
	"dados_hash" text NOT NULL,
	"coletado_em" timestamp with time zone NOT NULL,
	"recebido_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventario_snapshot_chave_unica" UNIQUE("agente_id","chave_envio"),
	CONSTRAINT "inventario_snapshot_tamanho" CHECK (octet_length("inventario_snapshot"."dados"::text) <= 524288),
	CONSTRAINT "inventario_snapshot_objeto" CHECK (jsonb_typeof("inventario_snapshot"."dados") = 'object')
);
--> statement-breakpoint
CREATE TABLE "tentativas_registro" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ip" "inet" NOT NULL,
	"ocorrida_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "maquinas" ADD COLUMN "campos_coletados" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "agentes" ADD CONSTRAINT "agentes_revogado_por_id_usuarios_id_fk" FOREIGN KEY ("revogado_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agentes" ADD CONSTRAINT "agentes_maquina_fk" FOREIGN KEY ("maquina_id","cliente_id") REFERENCES "public"."maquinas"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "codigos_registro" ADD CONSTRAINT "codigos_registro_gerado_por_id_usuarios_id_fk" FOREIGN KEY ("gerado_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "codigos_registro" ADD CONSTRAINT "codigos_registro_maquina_fk" FOREIGN KEY ("maquina_id","cliente_id") REFERENCES "public"."maquinas"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventario_snapshot" ADD CONSTRAINT "inventario_snapshot_agente_id_agentes_id_fk" FOREIGN KEY ("agente_id") REFERENCES "public"."agentes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventario_snapshot" ADD CONSTRAINT "inventario_snapshot_maquina_fk" FOREIGN KEY ("maquina_id","cliente_id") REFERENCES "public"."maquinas"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agentes_ativo_por_maquina" ON "agentes" USING btree ("maquina_id") WHERE "agentes"."revogado_em" is null;--> statement-breakpoint
CREATE INDEX "agentes_maquina_idx" ON "agentes" USING btree ("maquina_id");--> statement-breakpoint
CREATE UNIQUE INDEX "codigos_registro_aberto_por_maquina" ON "codigos_registro" USING btree ("maquina_id") WHERE "codigos_registro"."usado_em" is null and "codigos_registro"."revogado_em" is null;--> statement-breakpoint
CREATE INDEX "codigos_registro_maquina_idx" ON "codigos_registro" USING btree ("maquina_id");--> statement-breakpoint
CREATE INDEX "inventario_snapshot_maquina_idx" ON "inventario_snapshot" USING btree ("maquina_id","coletado_em");--> statement-breakpoint
CREATE INDEX "tentativas_registro_ip_idx" ON "tentativas_registro" USING btree ("ip","ocorrida_em");

-- ==========================================================================================
-- Stage 5, step 1: the collection agent on the server side (docs/etapa-5.md, D3 and D4).
-- The agent has no user. It is known by a token that is kept only as a hash, and it can do
-- nothing by itself: every write goes through the functions below, which find the machine from
-- the token. No function accepts "a machine id" from the agent, so a token can only ever touch
-- its own machine. The application role has NO insert/update/delete on these tables.
-- ==========================================================================================

-- ---------- Row level security (team reads; customers never) ----------
ALTER TABLE agentes ENABLE ROW LEVEL SECURITY;
ALTER TABLE codigos_registro ENABLE ROW LEVEL SECURITY;
ALTER TABLE tentativas_registro ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventario_snapshot ENABLE ROW LEVEL SECURITY;

CREATE POLICY agentes_ler ON agentes FOR SELECT
  USING (app_eh_equipe() AND app_tem_permissao('ver_maquinas') AND cliente_id IN (SELECT app_clientes_visiveis()));
CREATE POLICY codigos_registro_ler ON codigos_registro FOR SELECT
  USING (app_eh_equipe() AND app_tem_permissao('ver_maquinas') AND cliente_id IN (SELECT app_clientes_visiveis()));
CREATE POLICY inventario_snapshot_ler ON inventario_snapshot FOR SELECT
  USING (app_eh_equipe() AND app_tem_permissao('ver_maquinas') AND cliente_id IN (SELECT app_clientes_visiveis()));
-- tentativas_registro: no policy and no grant. Only the enrollment function reads and writes it.

-- ---------- Grants: read only, and never the hashes ----------
GRANT SELECT (id, maquina_id, cliente_id, versao, registrado_em, revogado_em, motivo_revogacao, revogado_por_id)
  ON agentes TO glpi_app;
GRANT SELECT (id, maquina_id, cliente_id, gerado_por_id, criado_em, expira_em, usado_em, revogado_em)
  ON codigos_registro TO glpi_app;
GRANT SELECT (id, maquina_id, cliente_id, agente_id, dados, coletado_em, recebido_em)
  ON inventario_snapshot TO glpi_app;

-- ---------- Machine record: where each collected value came from ----------
-- A manual edit of a collected field takes it off the "campos_coletados" list (the screen then
-- shows it as manual). The list itself can be written only by the agent's inventory function.
CREATE OR REPLACE FUNCTION maquinas_restringir_campos() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF app_eh_dono('maquinas') THEN
    RETURN NEW;
  END IF;
  IF NEW.cliente_id IS DISTINCT FROM OLD.cliente_id THEN
    RAISE EXCEPTION 'maquina_cliente_imutavel' USING ERRCODE = '42501';
  END IF;
  IF (NEW.status_agente, NEW.ultimo_contato_em, NEW.campos_coletados)
     IS DISTINCT FROM (OLD.status_agente, OLD.ultimo_contato_em, OLD.campos_coletados) THEN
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

-- ---------- Pure helper: the part of an inventory that says "the hardware changed" ----------
-- Free disk space, the drive letter and the uptime change all the time and are NOT hardware.
CREATE FUNCTION inventario_resumo_hardware(d jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE
AS $$
  SELECT jsonb_build_object(
    'fabricante', d #> '{maquina,fabricante}',
    'modelo', d #> '{maquina,modelo}',
    'numero_serie', d #> '{maquina,numeroSerie}',
    'processador', d #> '{hardware,processador}',
    'memoria_total_bytes', d #> '{hardware,memoriaTotalBytes}',
    'discos', coalesce((
      SELECT jsonb_agg(
        jsonb_build_object('tipo', x -> 'tipo', 'tamanho_bytes', x -> 'tamanhoBytes', 'numero_serie', x -> 'numeroSerie')
        ORDER BY x ->> 'numeroSerie', (x ->> 'tamanhoBytes')::numeric, x ->> 'tipo')
      FROM jsonb_array_elements(coalesce(d #> '{hardware,discos}', '[]'::jsonb)) x
    ), '[]'::jsonb)
  )
$$;

-- ---------- Internal: who is this token? (not callable by the application) ----------
-- Returns the agent row, or NULL when the token is unknown, revoked, the machine is inactive, or
-- the fingerprint does not match. A different fingerprint means the token is on another machine
-- (a cloned disk image or a copied token): the agent is REVOKED right here, the team sees the
-- event and must generate a new code. The caller must let the transaction commit.
CREATE FUNCTION agente_resolver(p_token_hash text, p_impressao text) RETURNS agentes
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes;
BEGIN
  SELECT * INTO a FROM agentes WHERE token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND OR a.revogado_em IS NOT NULL THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM maquinas WHERE id = a.maquina_id AND ativo) THEN
    RETURN NULL;
  END IF;
  IF a.impressao_hash IS DISTINCT FROM p_impressao THEN
    UPDATE agentes SET revogado_em = now(), motivo_revogacao = 'clone' WHERE id = a.id;
    UPDATE maquinas SET status_agente = 'sem_agente' WHERE id = a.maquina_id;
    INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
    VALUES (a.maquina_id, a.cliente_id, NULL, 'revogacao_agente', jsonb_build_object('motivo', 'clone'));
    INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
    VALUES (NULL, 'agente_clone_detectado', 'maquinas', a.maquina_id, a.cliente_id);
    RETURN NULL;
  END IF;
  RETURN a;
END
$$;

-- ---------- Enrollment: code + fingerprint -> the agent exists ----------
-- Returns 'ok', 'invalido' (unknown, expired, used or revoked code: the same answer for all) or
-- 'bloqueado' (too many wrong codes from this address). The token is made by the API and arrives
-- here only as a hash.
CREATE FUNCTION agente_registrar(
  p_codigo_hash text, p_token_hash text, p_impressao text, p_versao text, p_ip inet
) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  c codigos_registro;
  v_antigo agentes;
BEGIN
  DELETE FROM tentativas_registro WHERE ocorrida_em < now() - interval '1 day';
  IF (SELECT count(*) FROM tentativas_registro
      WHERE ip = p_ip AND ocorrida_em > now() - interval '15 minutes') >= 5 THEN
    RETURN 'bloqueado';
  END IF;

  SELECT cr.* INTO c
  FROM codigos_registro cr
  JOIN maquinas m ON m.id = cr.maquina_id AND m.ativo
  WHERE cr.codigo_hash = p_codigo_hash
    AND cr.usado_em IS NULL AND cr.revogado_em IS NULL AND cr.expira_em > now()
  FOR UPDATE OF cr;
  IF NOT FOUND THEN
    INSERT INTO tentativas_registro (ip) VALUES (p_ip);
    RETURN 'invalido';
  END IF;

  UPDATE codigos_registro SET usado_em = now() WHERE id = c.id;

  SELECT * INTO v_antigo FROM agentes WHERE maquina_id = c.maquina_id AND revogado_em IS NULL;
  IF FOUND THEN
    UPDATE agentes SET revogado_em = now(), motivo_revogacao = 'substituido' WHERE id = v_antigo.id;
    INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
    VALUES (c.maquina_id, c.cliente_id, NULL, 'revogacao_agente', jsonb_build_object('motivo', 'substituido'));
  END IF;

  INSERT INTO agentes (maquina_id, cliente_id, token_hash, impressao_hash, versao)
  VALUES (c.maquina_id, c.cliente_id, p_token_hash, p_impressao, p_versao);
  UPDATE maquinas SET status_agente = 'com_agente', ultimo_contato_em = now() WHERE id = c.maquina_id;
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
  VALUES (c.maquina_id, c.cliente_id, NULL, 'instalacao_agente', jsonb_build_object('versao', p_versao));
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, ip)
  VALUES (NULL, 'agente_registrado', 'maquinas', c.maquina_id, c.cliente_id, p_ip);
  RETURN 'ok';
END
$$;

-- ---------- Heartbeat: "I am alive" ----------
CREATE FUNCTION agente_batimento(p_token_hash text, p_impressao text, p_versao text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
BEGIN
  IF a.id IS NULL THEN
    RETURN false;
  END IF;
  UPDATE agentes SET versao = p_versao WHERE id = a.id AND versao IS DISTINCT FROM p_versao;
  UPDATE maquinas SET ultimo_contato_em = now(), status_agente = 'com_agente' WHERE id = a.maquina_id;
  RETURN true;
END
$$;

-- ---------- Inventory ----------
-- Returns 'nao_autorizado', 'repetido' (same send key, or the stable content is identical to the
-- latest one: nothing new to keep) or 'gravado'. "The collected value wins" over a manual one
-- (David, D4): the previous manual value stays in the machine history (troca_* events, written by
-- the trigger on maquinas), and the record shows the origin. Never overwritten with an empty value.
CREATE FUNCTION agente_inventario(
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
    anydesk_id = coalesce(v_anydesk, m.anydesk_id)
  WHERE m.id = a.maquina_id;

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

-- ---------- The team: generate / revoke a code, revoke the agent ----------
-- SECURITY DEFINER so that the code, the event and the audit record are written together; the
-- rules are checked here again (team user, permission, machine inside the user's visible customers)
-- on top of the checks the API makes.
CREATE FUNCTION agente_exigir_equipe(p_maquina uuid) RETURNS maquinas
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  m maquinas;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('editar_maquinas') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM maquinas WHERE id = p_maquina AND cliente_id IN (SELECT app_clientes_visiveis());
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  RETURN m;
END
$$;

CREATE FUNCTION agente_gerar_codigo(p_maquina uuid, p_codigo_hash text) RETURNS timestamptz
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  m maquinas := agente_exigir_equipe(p_maquina);
  v_expira timestamptz := now() + interval '24 hours';
BEGIN
  IF NOT m.ativo THEN
    RAISE EXCEPTION 'maquina_inativa' USING ERRCODE = 'P0001';
  END IF;
  UPDATE codigos_registro SET revogado_em = now()
  WHERE maquina_id = m.id AND usado_em IS NULL AND revogado_em IS NULL;
  INSERT INTO codigos_registro (maquina_id, cliente_id, codigo_hash, gerado_por_id, expira_em)
  VALUES (m.id, m.cliente_id, p_codigo_hash, app_usuario_id(), v_expira);
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'agente_codigo_gerado', 'maquinas', m.id, m.cliente_id);
  RETURN v_expira;
END
$$;

CREATE FUNCTION agente_revogar_codigo(p_maquina uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  m maquinas := agente_exigir_equipe(p_maquina);
  v_n integer;
BEGIN
  UPDATE codigos_registro SET revogado_em = now()
  WHERE maquina_id = m.id AND usado_em IS NULL AND revogado_em IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n > 0 THEN
    INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
    VALUES (app_usuario_id(), 'agente_codigo_revogado', 'maquinas', m.id, m.cliente_id);
  END IF;
  RETURN v_n > 0;
END
$$;

CREATE FUNCTION agente_revogar(p_maquina uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  m maquinas := agente_exigir_equipe(p_maquina);
  v_n integer;
BEGIN
  UPDATE agentes SET revogado_em = now(), motivo_revogacao = 'equipe', revogado_por_id = app_usuario_id()
  WHERE maquina_id = m.id AND revogado_em IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN
    RETURN false;
  END IF;
  UPDATE maquinas SET status_agente = 'sem_agente' WHERE id = m.id;
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
  VALUES (m.id, m.cliente_id, app_usuario_id(), 'revogacao_agente', jsonb_build_object('motivo', 'equipe'));
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'agente_revogado', 'maquinas', m.id, m.cliente_id);
  RETURN true;
END
$$;

-- ---------- Who can call what ----------
REVOKE ALL ON FUNCTION inventario_resumo_hardware(jsonb), agente_resolver(text, text),
  agente_registrar(text, text, text, text, inet), agente_batimento(text, text, text),
  agente_inventario(text, text, uuid, jsonb, text, timestamptz),
  agente_exigir_equipe(uuid), agente_gerar_codigo(uuid, text), agente_revogar_codigo(uuid),
  agente_revogar(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION agente_registrar(text, text, text, text, inet),
  agente_batimento(text, text, text),
  agente_inventario(text, text, uuid, jsonb, text, timestamptz),
  agente_gerar_codigo(uuid, text), agente_revogar_codigo(uuid), agente_revogar(uuid) TO glpi_app;
