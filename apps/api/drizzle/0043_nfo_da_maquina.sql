ALTER TYPE "public"."acao_auditoria" ADD VALUE 'nfo_recebido';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'nfo_baixado';--> statement-breakpoint
CREATE TABLE "maquina_nfo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"maquina_id" uuid NOT NULL,
	"acao_id" uuid NOT NULL,
	"pedido_por_id" uuid,
	"gerado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"tamanho_bytes" integer NOT NULL,
	"tamanho_compactado_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"chave_objeto" text NOT NULL,
	"expira_em" timestamp with time zone NOT NULL,
	CONSTRAINT "maquina_nfo_acao_unica" UNIQUE("acao_id"),
	CONSTRAINT "maquina_nfo_tamanhos" CHECK ("maquina_nfo"."tamanho_bytes" between 1 and 268435456 and "maquina_nfo"."tamanho_compactado_bytes" between 1 and 67108864),
	CONSTRAINT "maquina_nfo_sha256" CHECK ("maquina_nfo"."sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "maquina_nfo" ADD CONSTRAINT "maquina_nfo_acao_id_acoes_remotas_id_fk" FOREIGN KEY ("acao_id") REFERENCES "public"."acoes_remotas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maquina_nfo" ADD CONSTRAINT "maquina_nfo_pedido_por_id_usuarios_id_fk" FOREIGN KEY ("pedido_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maquina_nfo" ADD CONSTRAINT "maquina_nfo_maquina_fk" FOREIGN KEY ("maquina_id","cliente_id") REFERENCES "public"."maquinas"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "maquina_nfo_maquina_idx" ON "maquina_nfo" USING btree ("maquina_id","gerado_em");--> statement-breakpoint
CREATE INDEX "maquina_nfo_expira_idx" ON "maquina_nfo" USING btree ("expira_em");--> statement-breakpoint

-- ==========================================================================================
-- The msinfo32 file (.nfo) of a machine (David, 2026-10-30; docs/superpowers/specs/2026-10-30-inventario-ampliado-e-nfo-design.md).
-- It carries processes, environment variables and user names, so:
--  - only the TEAM with the permission `baixar_nfo`, inside the portfolio, reads the rows (and so the key of the object); the portal never;
--  - the application role cannot write the table: rows are made by nfo_registrar() (the agent, for an action of ITS machine that was
--    handed to it and is still open, ONCE: acao_id is unique) and removed, once expired, by nfo_apagar_vencidos() (the system role);
--  - receiving and downloading go to the audit, never the content.
-- ==========================================================================================

ALTER TABLE acoes_remotas DROP CONSTRAINT acoes_remotas_acao_valida;--> statement-breakpoint
ALTER TABLE acoes_remotas ADD CONSTRAINT acoes_remotas_acao_valida CHECK (acao IN
  ('impressora_reiniciar', 'impressora_limpar_fila', 'rede_limpar_dns', 'rede_renovar_ip', 'limpar_temporarios', 'reiniciar', 'gerar_nfo'));--> statement-breakpoint

ALTER TABLE maquina_nfo ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY maquina_nfo_ler ON maquina_nfo FOR SELECT
  USING (app_eh_equipe() AND app_tem_permissao('baixar_nfo') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
GRANT SELECT (id, cliente_id, maquina_id, acao_id, pedido_por_id, gerado_em, tamanho_bytes, tamanho_compactado_bytes, sha256,
  chave_objeto, expira_em) ON maquina_nfo TO glpi_app;--> statement-breakpoint

-- The request function of 0027 with `gerar_nfo` in the list (nothing else changes; the grants stay).
CREATE OR REPLACE FUNCTION acao_remota_pedir(p_maquina uuid, p_acao text, p_prazo integer) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  m maquinas;
  c clientes;
  v_id uuid;
  v_prazo integer;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('executar_acoes_remotas') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM maquinas WHERE id = p_maquina AND cliente_id IN (SELECT app_clientes_visiveis()) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_acao NOT IN ('impressora_reiniciar', 'impressora_limpar_fila', 'rede_limpar_dns', 'rede_renovar_ip', 'limpar_temporarios', 'reiniciar', 'gerar_nfo') THEN
    RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
  END IF;
  IF p_acao = 'reiniciar' THEN
    v_prazo := coalesce(p_prazo, 300);
    IF v_prazo NOT BETWEEN 60 AND 1800 THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
  END IF;
  SELECT * INTO c FROM clientes WHERE id = m.cliente_id;
  IF NOT c.acoes_remotas_ativas THEN
    RAISE EXCEPTION 'acoes_desligadas';
  END IF;
  IF NOT m.ativo OR m.pendente_aprovacao THEN
    RAISE EXCEPTION 'maquina_indisponivel';
  END IF;
  IF m.status_agente <> 'com_agente' OR m.ultimo_contato_em IS NULL OR m.ultimo_contato_em < now() - interval '15 minutes'
     OR NOT EXISTS (SELECT 1 FROM agentes WHERE maquina_id = m.id AND revogado_em IS NULL) THEN
    RAISE EXCEPTION 'maquina_offline';
  END IF;
  IF EXISTS (SELECT 1 FROM acoes_remotas WHERE maquina_id = m.id AND concluida_em IS NULL AND pedida_em > now() - interval '15 minutes'
             AND (entregue_em IS NOT NULL OR expira_em > now())) THEN
    RAISE EXCEPTION 'acao_em_andamento';
  END IF;
  IF (SELECT count(*) FROM acoes_remotas WHERE maquina_id = m.id AND pedida_em > now() - interval '1 hour') >= 20 THEN
    RAISE EXCEPTION 'muitas_acoes';
  END IF;
  INSERT INTO acoes_remotas (cliente_id, maquina_id, acao, prazo_segundos, pedida_por_id, expira_em)
  VALUES (m.cliente_id, m.id, p_acao, v_prazo, app_usuario_id(), now() + interval '10 minutes') RETURNING id INTO v_id;
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
  VALUES (m.id, m.cliente_id, app_usuario_id(), 'acao_remota_pedida', jsonb_build_object('acao', p_acao, 'id', v_id));
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'acao_remota_pedida', 'maquinas', m.id, m.cliente_id);
  RETURN v_id;
END
$$;--> statement-breakpoint

-- ---------- The agent registers the file of one of ITS actions ----------
-- NULL = the agent is not authorized (the API answers 401). Otherwise it returns the key of the object, which the API then writes to
-- the object store INSIDE the same transaction (if the write fails, the row is rolled back). Refusals: 'acao_nao_e_sua' (not of this
-- machine, or unknown), 'acao_invalida' (not gerar_nfo, never handed over, or already closed), 'nfo_ja_enviado', 'maquina_indisponivel',
-- 'dados_invalidos'.
CREATE FUNCTION nfo_registrar(
  p_token_hash text, p_impressao text, p_acao uuid, p_id uuid, p_tamanho integer, p_compactado integer, p_sha256 text, p_retencao_dias integer
) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
  v acoes_remotas;
  v_chave text;
BEGIN
  IF a.id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v FROM acoes_remotas WHERE id = p_acao FOR UPDATE;
  IF NOT FOUND OR v.maquina_id <> a.maquina_id THEN
    RAISE EXCEPTION 'acao_nao_e_sua' USING ERRCODE = '42501';
  END IF;
  IF v.acao <> 'gerar_nfo' OR v.entregue_em IS NULL OR v.concluida_em IS NOT NULL THEN
    RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM maquina_nfo WHERE acao_id = v.id) THEN
    RAISE EXCEPTION 'nfo_ja_enviado' USING ERRCODE = '23505';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM maquinas WHERE id = a.maquina_id AND ativo AND NOT pendente_aprovacao) THEN
    RAISE EXCEPTION 'maquina_indisponivel' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_tamanho NOT BETWEEN 1 AND 268435456 OR p_compactado NOT BETWEEN 1 AND 67108864
     OR p_sha256 !~ '^[0-9a-f]{64}$' OR p_retencao_dias NOT BETWEEN 1 AND 3650 THEN
    RAISE EXCEPTION 'dados_invalidos' USING ERRCODE = '22023';
  END IF;
  v_chave := 'nfo/' || a.cliente_id || '/' || a.maquina_id || '/' || p_id || '.nfo.gz';
  INSERT INTO maquina_nfo (id, cliente_id, maquina_id, acao_id, pedido_por_id, tamanho_bytes, tamanho_compactado_bytes, sha256, chave_objeto, expira_em)
  VALUES (p_id, a.cliente_id, a.maquina_id, v.id, v.pedida_por_id, p_tamanho, p_compactado, p_sha256, v_chave,
          now() + make_interval(days => p_retencao_dias));
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (NULL, 'nfo_recebido', 'maquinas', a.maquina_id, a.cliente_id);
  RETURN v_chave;
END
$$;--> statement-breakpoint

-- ---------- Retention: the system role lists what expired and removes only that ----------
CREATE FUNCTION nfo_vencidos() RETURNS TABLE (o_id uuid, o_chave text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT id, chave_objeto FROM maquina_nfo WHERE expira_em <= now() ORDER BY expira_em LIMIT 200
$$;--> statement-breakpoint

-- Whatever the ids it is given, it removes only rows whose time is over; the removal is audited by total (never by content).
CREATE FUNCTION nfo_apagar_vencidos(p_ids uuid[]) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_n integer;
BEGIN
  WITH apagadas AS (
    DELETE FROM maquina_nfo WHERE id = ANY(p_ids) AND expira_em <= now() RETURNING id
  )
  SELECT count(*) INTO v_n FROM apagadas;
  IF v_n > 0 THEN
    INSERT INTO auditoria (usuario_id, acao, entidade, detalhes)
    VALUES (NULL, 'retencao_executada', 'maquina_nfo', jsonb_build_object('total_removido', v_n, 'origem', 'agendada'));
  END IF;
  RETURN v_n;
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION nfo_registrar(text, text, uuid, uuid, integer, integer, text, integer), nfo_vencidos(), nfo_apagar_vencidos(uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION nfo_registrar(text, text, uuid, uuid, integer, integer, text, integer) TO glpi_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION nfo_vencidos(), nfo_apagar_vencidos(uuid[]) TO glpi_sistema;
