ALTER TYPE "public"."acao_auditoria" ADD VALUE 'agente_distribuicao_alterada';--> statement-breakpoint
ALTER TYPE "public"."tipo_evento_maquina" ADD VALUE 'atualizacao_agente';--> statement-breakpoint
ALTER TYPE "public"."tipo_evento_maquina" ADD VALUE 'atualizacao_agente_recusada';--> statement-breakpoint
CREATE TABLE "agente_arquivos" (
	"versao_id" uuid PRIMARY KEY NOT NULL,
	"conteudo" "bytea" NOT NULL,
	CONSTRAINT "agente_arquivos_tamanho" CHECK (octet_length("agente_arquivos"."conteudo") between 1 and 67108864)
);
--> statement-breakpoint
CREATE TABLE "agente_atualizacoes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agente_id" uuid NOT NULL,
	"maquina_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"versao_origem" text NOT NULL,
	"versao_alvo" text NOT NULL,
	"resultado" text NOT NULL,
	"motivo" text NOT NULL,
	"ocorrida_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agente_atualizacoes_resultado" CHECK ("agente_atualizacoes"."resultado" in ('aplicada', 'recusada', 'revertida'))
);
--> statement-breakpoint
CREATE TABLE "agente_distribuicao" (
	"plataforma" text PRIMARY KEY NOT NULL,
	"versao_estavel_id" uuid,
	"alterado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"alterado_por_id" uuid,
	"motivo" text,
	CONSTRAINT "agente_distribuicao_plataforma" CHECK ("agente_distribuicao"."plataforma" in ('windows-amd64'))
);
--> statement-breakpoint
CREATE TABLE "agente_versoes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plataforma" text NOT NULL,
	"versao" text NOT NULL,
	"manifesto" text NOT NULL,
	"assinatura" text NOT NULL,
	"tamanho" integer NOT NULL,
	"sha256" text NOT NULL,
	"emitido_em" timestamp with time zone NOT NULL,
	"publicado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"publicado_por" text NOT NULL,
	CONSTRAINT "agente_versoes_unica" UNIQUE("plataforma","versao"),
	CONSTRAINT "agente_versoes_plataforma" CHECK ("agente_versoes"."plataforma" in ('windows-amd64')),
	CONSTRAINT "agente_versoes_formato" CHECK ("agente_versoes"."versao" ~ '^(0|[1-9][0-9]{0,3})[.](0|[1-9][0-9]{0,3})[.](0|[1-9][0-9]{0,3})$'),
	CONSTRAINT "agente_versoes_sha256" CHECK ("agente_versoes"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "agente_versoes_tamanho" CHECK ("agente_versoes"."tamanho" between 1 and 67108864)
);
--> statement-breakpoint
ALTER TABLE "agente_arquivos" ADD CONSTRAINT "agente_arquivos_versao_id_agente_versoes_id_fk" FOREIGN KEY ("versao_id") REFERENCES "public"."agente_versoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agente_atualizacoes" ADD CONSTRAINT "agente_atualizacoes_agente_id_agentes_id_fk" FOREIGN KEY ("agente_id") REFERENCES "public"."agentes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agente_atualizacoes" ADD CONSTRAINT "agente_atualizacoes_maquina_fk" FOREIGN KEY ("maquina_id","cliente_id") REFERENCES "public"."maquinas"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agente_distribuicao" ADD CONSTRAINT "agente_distribuicao_versao_estavel_id_agente_versoes_id_fk" FOREIGN KEY ("versao_estavel_id") REFERENCES "public"."agente_versoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agente_distribuicao" ADD CONSTRAINT "agente_distribuicao_alterado_por_id_usuarios_id_fk" FOREIGN KEY ("alterado_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agente_atualizacoes_maquina_idx" ON "agente_atualizacoes" USING btree ("maquina_id","ocorrida_em");
-- ==========================================================================================
-- Stage 5, step 6: self-update of the agent, server side (docs/etapa-5.md, D7).
-- The signing key is NOT in the system. A release arrives already signed (by the publishing tool, which connects as the
-- owner); the agent verifies the signature against public keys that are inside the program, and the privileged updater
-- verifies it again. Here the system only stores and offers: even a stolen database cannot make an agent run code.
--  - Only an administrator reads the list of versions; the file is never selectable by the application role.
--  - An agent is offered ONLY the stable version of its platform, and only that one can be downloaded. Pausing the
--    distribution (no stable version) offers nothing.
--  - The result of an attempt is stored in an insert-only table through a function that finds the machine from the token
--    (a token can only report about its own machine) and writes the event in the history of the machine.
-- ==========================================================================================

-- ---------- Row level security ----------
ALTER TABLE agente_versoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE agente_arquivos ENABLE ROW LEVEL SECURITY;
ALTER TABLE agente_distribuicao ENABLE ROW LEVEL SECURITY;
ALTER TABLE agente_atualizacoes ENABLE ROW LEVEL SECURITY;

CREATE POLICY agente_versoes_ler ON agente_versoes FOR SELECT
  USING (app_eh_equipe() AND app_tem_permissao('gerenciar_configuracoes'));
CREATE POLICY agente_distribuicao_ler ON agente_distribuicao FOR SELECT
  USING (app_eh_equipe() AND app_tem_permissao('gerenciar_configuracoes'));
CREATE POLICY agente_atualizacoes_ler ON agente_atualizacoes FOR SELECT
  USING (app_eh_equipe() AND app_tem_permissao('ver_maquinas') AND cliente_id IN (SELECT app_clientes_visiveis()));
-- agente_arquivos: no policy and no grant. Only the download function reads it.

-- ---------- Grants: read only; the signed text and the file are not selectable ----------
GRANT SELECT (id, plataforma, versao, tamanho, sha256, emitido_em, publicado_em, publicado_por)
  ON agente_versoes TO glpi_app;
GRANT SELECT (plataforma, versao_estavel_id, alterado_em, alterado_por_id, motivo)
  ON agente_distribuicao TO glpi_app;
GRANT SELECT (id, maquina_id, cliente_id, agente_id, versao_origem, versao_alvo, resultado, motivo, ocorrida_em)
  ON agente_atualizacoes TO glpi_app;

-- ---------- The agent asks: is there a version for me? ----------
-- Answers 'nao_autorizado' (unknown or revoked token, or another machine's fingerprint), 'nenhuma' (distribution paused,
-- or never set) or 'oferta' with the signed manifest and its signature, exactly as published. The agent decides whether the
-- version is newer; the system does not compare, so a mistake here can never push an old version by itself.
CREATE FUNCTION agente_atualizacao_oferta(p_token_hash text, p_impressao text, p_plataforma text)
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
  SELECT av.* INTO v
  FROM agente_distribuicao d JOIN agente_versoes av ON av.id = d.versao_estavel_id
  WHERE d.plataforma = p_plataforma;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'nenhuma'::text, NULL::text, NULL::text;
    RETURN;
  END IF;
  RETURN QUERY SELECT 'oferta'::text, v.manifesto, v.assinatura;
END
$$;

-- ---------- The agent downloads the file of the stable version ----------
CREATE FUNCTION agente_atualizacao_arquivo(p_token_hash text, p_impressao text, p_plataforma text, p_versao text)
RETURNS TABLE (estado text, conteudo bytea)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
  v_conteudo bytea;
BEGIN
  IF a.id IS NULL THEN
    RETURN QUERY SELECT 'nao_autorizado'::text, NULL::bytea;
    RETURN;
  END IF;
  SELECT ar.conteudo INTO v_conteudo
  FROM agente_distribuicao d
  JOIN agente_versoes av ON av.id = d.versao_estavel_id AND av.versao = p_versao
  JOIN agente_arquivos ar ON ar.versao_id = av.id
  WHERE d.plataforma = p_plataforma;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'nao_encontrado'::text, NULL::bytea;
    RETURN;
  END IF;
  RETURN QUERY SELECT 'ok'::text, v_conteudo;
END
$$;

-- ---------- The agent reports how an attempt ended ----------
-- Insert only. At most 20 reports per agent per day (more are accepted and dropped), so a stuck agent cannot fill the
-- table. The history of the machine gets one event; the reason is a code from a closed list.
CREATE FUNCTION agente_atualizacao_resultado(
  p_token_hash text, p_impressao text, p_origem text, p_alvo text, p_resultado text, p_motivo text
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
BEGIN
  IF a.id IS NULL THEN
    RETURN false;
  END IF;
  IF p_resultado NOT IN ('aplicada', 'recusada', 'revertida')
     OR p_motivo NOT IN ('ok', 'manifesto_invalido', 'assinatura_invalida', 'plataforma_diferente', 'versao_nao_maior',
       'tamanho_diferente', 'hash_diferente', 'download_falhou', 'preparo_falhou', 'troca_falhou', 'nao_subiu_a_tempo',
       'sem_chave_configurada', 'atualizador_indisponivel')
     OR p_origem !~ '^(0|[1-9][0-9]{0,3})[.](0|[1-9][0-9]{0,3})[.](0|[1-9][0-9]{0,3})$'
     OR p_alvo !~ '^(0|[1-9][0-9]{0,3})[.](0|[1-9][0-9]{0,3})[.](0|[1-9][0-9]{0,3})$' THEN
    RAISE EXCEPTION 'atualizacao_dados_invalidos' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM agente_atualizacoes WHERE agente_id = a.id AND ocorrida_em > now() - interval '1 day') >= 20 THEN
    RETURN true;
  END IF;
  INSERT INTO agente_atualizacoes (agente_id, maquina_id, cliente_id, versao_origem, versao_alvo, resultado, motivo)
  VALUES (a.id, a.maquina_id, a.cliente_id, p_origem, p_alvo, p_resultado, p_motivo);
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
  VALUES (a.maquina_id, a.cliente_id, NULL,
    (CASE WHEN p_resultado = 'aplicada' THEN 'atualizacao_agente' ELSE 'atualizacao_agente_recusada' END)::tipo_evento_maquina,
    jsonb_build_object('de', p_origem, 'para', p_alvo, 'resultado', p_resultado, 'motivo', p_motivo));
  RETURN true;
END
$$;

-- ---------- The administrator chooses the stable version, or pauses ----------
-- Only an administrator (gerenciar_configuracoes). A null version = paused. Every change is audited with the reason.
CREATE FUNCTION agente_distribuicao_definir(p_plataforma text, p_versao_id uuid, p_motivo text) RETURNS void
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
  INSERT INTO agente_distribuicao (plataforma, versao_estavel_id, alterado_em, alterado_por_id, motivo)
  VALUES (p_plataforma, p_versao_id, now(), app_usuario_id(), left(p_motivo, 300))
  ON CONFLICT (plataforma) DO UPDATE
    SET versao_estavel_id = EXCLUDED.versao_estavel_id, alterado_em = now(),
        alterado_por_id = EXCLUDED.alterado_por_id, motivo = EXCLUDED.motivo;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, detalhes)
  VALUES (app_usuario_id(), 'agente_distribuicao_alterada', 'agente_distribuicao', p_versao_id,
    jsonb_build_object('motivo', left(p_motivo, 300), 'recurso', p_plataforma || ' ' || coalesce(v_versao, 'pausada')));
END
$$;

-- ---------- Who can call what ----------
REVOKE ALL ON FUNCTION agente_atualizacao_oferta(text, text, text), agente_atualizacao_arquivo(text, text, text, text),
  agente_atualizacao_resultado(text, text, text, text, text, text), agente_distribuicao_definir(text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION agente_atualizacao_oferta(text, text, text), agente_atualizacao_arquivo(text, text, text, text),
  agente_atualizacao_resultado(text, text, text, text, text, text), agente_distribuicao_definir(text, uuid, text) TO glpi_app;
