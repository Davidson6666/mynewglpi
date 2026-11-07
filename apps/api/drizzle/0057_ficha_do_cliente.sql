-- ==========================================================================================
-- The customer sheet, "ficha do cliente" (David, 2026-11-07; docs/superpowers/specs/2026-11-07-ficha-do-cliente-design.md).
-- General data, key contacts, network assets and free extra fields of a customer. TEAM ONLY: the customer portal never reaches it.
--  - Read: the team, for the customers the person sees (a technician only those of the carteira). Write: the same, with the permission
--    editar_ficha_cliente.
--  - The passwords (senha_cifrada, valor_cifrado of a secret extra field) are kept ENCRYPTED by the application (AES-256-GCM) and the
--    application role has NO column privilege on them: it reads and sets them only through the functions below, which check the
--    permission ver_senhas_da_ficha and that the customer is visible. The tables only say "has one" (tem_senha, tem_valor).
-- ==========================================================================================

ALTER TYPE "public"."acao_auditoria" ADD VALUE 'ficha_alterada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'ficha_senha_vista';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'ficha_exportada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'ficha_importada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'bling_conectado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'bling_consultado';--> statement-breakpoint

CREATE TABLE "ficha_cliente" (
	"cliente_id" uuid PRIMARY KEY NOT NULL,
	"inscricao_estadual" text,
	"telefone_principal" text,
	"horario_funcionamento" text,
	"data_cadastro" date,
	"tecnico_responsavel" text,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_por_id" uuid,
	CONSTRAINT "ficha_cliente_textos" CHECK (
		coalesce(length("ficha_cliente"."inscricao_estadual"), 0) <= 300 AND coalesce(length("ficha_cliente"."telefone_principal"), 0) <= 300
		AND coalesce(length("ficha_cliente"."horario_funcionamento"), 0) <= 300 AND coalesce(length("ficha_cliente"."tecnico_responsavel"), 0) <= 300)
);
--> statement-breakpoint
CREATE TABLE "ficha_contatos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"funcao" text NOT NULL,
	"nome" text,
	"email" text,
	"telefone" text,
	"posicao" integer NOT NULL,
	CONSTRAINT "ficha_contatos_id_cliente_unico" UNIQUE("id","cliente_id"),
	CONSTRAINT "ficha_contatos_funcao" CHECK (length("ficha_contatos"."funcao") between 1 and 300),
	CONSTRAINT "ficha_contatos_textos" CHECK (
		coalesce(length("ficha_contatos"."nome"), 0) <= 300 AND coalesce(length("ficha_contatos"."email"), 0) <= 254
		AND coalesce(length("ficha_contatos"."telefone"), 0) <= 300)
);
--> statement-breakpoint
CREATE TABLE "ficha_ativos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"nome" text,
	"marca_modelo" text,
	"ip_acesso" text,
	"usuario" text,
	"senha_cifrada" text,
	"tem_senha" boolean GENERATED ALWAYS AS ("senha_cifrada" IS NOT NULL) STORED NOT NULL,
	"observacoes" text,
	"posicao" integer NOT NULL,
	CONSTRAINT "ficha_ativos_id_cliente_unico" UNIQUE("id","cliente_id"),
	CONSTRAINT "ficha_ativos_tipo" CHECK ("ficha_ativos"."tipo" in ('roteador', 'link_internet', 'switch', 'access_point', 'servidor_nas', 'nobreak', 'outro')),
	CONSTRAINT "ficha_ativos_textos" CHECK (
		coalesce(length("ficha_ativos"."nome"), 0) <= 300 AND coalesce(length("ficha_ativos"."marca_modelo"), 0) <= 300
		AND coalesce(length("ficha_ativos"."ip_acesso"), 0) <= 300 AND coalesce(length("ficha_ativos"."usuario"), 0) <= 300
		AND coalesce(length("ficha_ativos"."observacoes"), 0) <= 2000)
);
--> statement-breakpoint
CREATE TABLE "ficha_campos_extras" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"escopo" text NOT NULL,
	"contato_id" uuid,
	"ativo_id" uuid,
	"rotulo" text NOT NULL,
	"secreto" boolean DEFAULT false NOT NULL,
	"valor" text,
	"valor_cifrado" text,
	"tem_valor" boolean GENERATED ALWAYS AS ("valor" IS NOT NULL OR "valor_cifrado" IS NOT NULL) STORED NOT NULL,
	"posicao" integer NOT NULL,
	CONSTRAINT "ficha_campos_extras_rotulo" CHECK (length("ficha_campos_extras"."rotulo") between 1 and 100),
	CONSTRAINT "ficha_campos_extras_valor" CHECK (coalesce(length("ficha_campos_extras"."valor"), 0) <= 2000),
	CONSTRAINT "ficha_campos_extras_alvo" CHECK (
		("ficha_campos_extras"."escopo" = 'geral' AND "ficha_campos_extras"."contato_id" IS NULL AND "ficha_campos_extras"."ativo_id" IS NULL)
		OR ("ficha_campos_extras"."escopo" = 'contato' AND "ficha_campos_extras"."contato_id" IS NOT NULL AND "ficha_campos_extras"."ativo_id" IS NULL)
		OR ("ficha_campos_extras"."escopo" = 'ativo' AND "ficha_campos_extras"."ativo_id" IS NOT NULL AND "ficha_campos_extras"."contato_id" IS NULL)),
	-- A secret field keeps only the encrypted value; an open one never keeps an encrypted value.
	CONSTRAINT "ficha_campos_extras_secreto" CHECK (
		("ficha_campos_extras"."secreto" AND "ficha_campos_extras"."valor" IS NULL)
		OR (NOT "ficha_campos_extras"."secreto" AND "ficha_campos_extras"."valor_cifrado" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "ficha_cliente" ADD CONSTRAINT "ficha_cliente_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ficha_cliente" ADD CONSTRAINT "ficha_cliente_atualizado_por_id_usuarios_id_fk" FOREIGN KEY ("atualizado_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ficha_contatos" ADD CONSTRAINT "ficha_contatos_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ficha_ativos" ADD CONSTRAINT "ficha_ativos_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ficha_campos_extras" ADD CONSTRAINT "ficha_campos_extras_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ficha_campos_extras" ADD CONSTRAINT "ficha_campos_extras_contato_fk" FOREIGN KEY ("contato_id","cliente_id") REFERENCES "public"."ficha_contatos"("id","cliente_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ficha_campos_extras" ADD CONSTRAINT "ficha_campos_extras_ativo_fk" FOREIGN KEY ("ativo_id","cliente_id") REFERENCES "public"."ficha_ativos"("id","cliente_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ficha_contatos_cliente_idx" ON "ficha_contatos" USING btree ("cliente_id","posicao");--> statement-breakpoint
CREATE INDEX "ficha_ativos_cliente_idx" ON "ficha_ativos" USING btree ("cliente_id","posicao");--> statement-breakpoint
CREATE INDEX "ficha_campos_extras_cliente_idx" ON "ficha_campos_extras" USING btree ("cliente_id","posicao");--> statement-breakpoint

-- ---------- Row level security: the team, inside the portfolio; writing needs editar_ficha_cliente ----------
ALTER TABLE ficha_cliente ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY ficha_cliente_ler ON ficha_cliente FOR SELECT
  USING (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
CREATE POLICY ficha_cliente_gravar ON ficha_cliente FOR INSERT
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('editar_ficha_cliente') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
CREATE POLICY ficha_cliente_alterar ON ficha_cliente FOR UPDATE
  USING (app_eh_equipe() AND app_tem_permissao('editar_ficha_cliente') AND cliente_id IN (SELECT app_clientes_visiveis()))
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('editar_ficha_cliente') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint

ALTER TABLE ficha_contatos ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY ficha_contatos_ler ON ficha_contatos FOR SELECT
  USING (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
CREATE POLICY ficha_contatos_gravar ON ficha_contatos FOR INSERT
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('editar_ficha_cliente') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
CREATE POLICY ficha_contatos_alterar ON ficha_contatos FOR UPDATE
  USING (app_eh_equipe() AND app_tem_permissao('editar_ficha_cliente') AND cliente_id IN (SELECT app_clientes_visiveis()))
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('editar_ficha_cliente') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
CREATE POLICY ficha_contatos_apagar ON ficha_contatos FOR DELETE
  USING (app_eh_equipe() AND app_tem_permissao('editar_ficha_cliente') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint

ALTER TABLE ficha_ativos ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY ficha_ativos_ler ON ficha_ativos FOR SELECT
  USING (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
CREATE POLICY ficha_ativos_gravar ON ficha_ativos FOR INSERT
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('editar_ficha_cliente') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
CREATE POLICY ficha_ativos_alterar ON ficha_ativos FOR UPDATE
  USING (app_eh_equipe() AND app_tem_permissao('editar_ficha_cliente') AND cliente_id IN (SELECT app_clientes_visiveis()))
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('editar_ficha_cliente') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
CREATE POLICY ficha_ativos_apagar ON ficha_ativos FOR DELETE
  USING (app_eh_equipe() AND app_tem_permissao('editar_ficha_cliente') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint

ALTER TABLE ficha_campos_extras ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY ficha_campos_extras_ler ON ficha_campos_extras FOR SELECT
  USING (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
CREATE POLICY ficha_campos_extras_gravar ON ficha_campos_extras FOR INSERT
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('editar_ficha_cliente') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
CREATE POLICY ficha_campos_extras_alterar ON ficha_campos_extras FOR UPDATE
  USING (app_eh_equipe() AND app_tem_permissao('editar_ficha_cliente') AND cliente_id IN (SELECT app_clientes_visiveis()))
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('editar_ficha_cliente') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
CREATE POLICY ficha_campos_extras_apagar ON ficha_campos_extras FOR DELETE
  USING (app_eh_equipe() AND app_tem_permissao('editar_ficha_cliente') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint

-- ---------- Column privileges: never the encrypted columns ----------
GRANT SELECT, INSERT, UPDATE ON ficha_cliente TO glpi_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ficha_contatos TO glpi_app;--> statement-breakpoint
GRANT DELETE ON ficha_ativos TO glpi_app;--> statement-breakpoint
GRANT SELECT (id, cliente_id, tipo, nome, marca_modelo, ip_acesso, usuario, tem_senha, observacoes, posicao) ON ficha_ativos TO glpi_app;--> statement-breakpoint
GRANT INSERT (id, cliente_id, tipo, nome, marca_modelo, ip_acesso, usuario, observacoes, posicao) ON ficha_ativos TO glpi_app;--> statement-breakpoint
GRANT UPDATE (tipo, nome, marca_modelo, ip_acesso, usuario, observacoes, posicao) ON ficha_ativos TO glpi_app;--> statement-breakpoint
GRANT DELETE ON ficha_campos_extras TO glpi_app;--> statement-breakpoint
GRANT SELECT (id, cliente_id, escopo, contato_id, ativo_id, rotulo, secreto, valor, tem_valor, posicao) ON ficha_campos_extras TO glpi_app;--> statement-breakpoint
GRANT INSERT (id, cliente_id, escopo, contato_id, ativo_id, rotulo, secreto, valor, posicao) ON ficha_campos_extras TO glpi_app;--> statement-breakpoint
GRANT UPDATE (rotulo, valor, posicao) ON ficha_campos_extras TO glpi_app;--> statement-breakpoint

-- ---------- The only ways to read or set a password ----------
-- Reading one (for the "Mostrar" button): who may see passwords, in a customer the person sees. A missing item and an item of a
-- customer outside the portfolio answer the same way.
CREATE FUNCTION ficha_senha_ler(p_alvo text, p_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_cliente uuid;
  v_cifrado text;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('ver_senhas_da_ficha') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_alvo = 'ativo' THEN
    SELECT cliente_id, senha_cifrada INTO v_cliente, v_cifrado FROM ficha_ativos WHERE id = p_id;
  ELSIF p_alvo = 'extra' THEN
    SELECT cliente_id, valor_cifrado INTO v_cliente, v_cifrado FROM ficha_campos_extras WHERE id = p_id;
  ELSE
    RAISE EXCEPTION 'alvo_invalido' USING ERRCODE = '22023';
  END IF;
  IF v_cliente IS NULL OR v_cliente NOT IN (SELECT app_clientes_visiveis()) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  RETURN v_cifrado;
END
$$;--> statement-breakpoint

-- Setting or erasing one (null): who may see passwords AND edit the sheet. A field that is not secret never gets an encrypted value.
CREATE FUNCTION ficha_senha_definir(p_alvo text, p_id uuid, p_cifrado text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_cliente uuid;
  v_secreto boolean;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('ver_senhas_da_ficha') OR NOT app_tem_permissao('editar_ficha_cliente') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_alvo = 'ativo' THEN
    SELECT cliente_id INTO v_cliente FROM ficha_ativos WHERE id = p_id;
  ELSIF p_alvo = 'extra' THEN
    SELECT cliente_id, secreto INTO v_cliente, v_secreto FROM ficha_campos_extras WHERE id = p_id;
  ELSE
    RAISE EXCEPTION 'alvo_invalido' USING ERRCODE = '22023';
  END IF;
  IF v_cliente IS NULL OR v_cliente NOT IN (SELECT app_clientes_visiveis()) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_alvo = 'ativo' THEN
    UPDATE ficha_ativos SET senha_cifrada = p_cifrado WHERE id = p_id;
  ELSE
    IF NOT v_secreto THEN
      RAISE EXCEPTION 'campo_nao_secreto' USING ERRCODE = '22023';
    END IF;
    UPDATE ficha_campos_extras SET valor_cifrado = p_cifrado WHERE id = p_id;
  END IF;
END
$$;--> statement-breakpoint

-- Every encrypted value of a customer (to export the sheet with its passwords).
CREATE FUNCTION ficha_senhas_do_cliente(p_cliente uuid) RETURNS TABLE (alvo text, id uuid, cifrado text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('ver_senhas_da_ficha') OR p_cliente NOT IN (SELECT app_clientes_visiveis()) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT 'ativo'::text, a.id, a.senha_cifrada FROM ficha_ativos a WHERE a.cliente_id = p_cliente AND a.senha_cifrada IS NOT NULL
    UNION ALL
    SELECT 'extra'::text, e.id, e.valor_cifrado FROM ficha_campos_extras e WHERE e.cliente_id = p_cliente AND e.valor_cifrado IS NOT NULL;
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION ficha_senha_ler(text, uuid), ficha_senha_definir(text, uuid, text), ficha_senhas_do_cliente(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ficha_senha_ler(text, uuid), ficha_senha_definir(text, uuid, text), ficha_senhas_do_cliente(uuid) TO glpi_app;
