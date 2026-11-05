CREATE TABLE "orcamento_itens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"orcamento_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"maquina_id" uuid,
	"posicao" integer NOT NULL,
	"descricao" text NOT NULL,
	"quantidade" integer NOT NULL,
	"valor_unitario_centavos" bigint NOT NULL,
	CONSTRAINT "orcamento_itens_descricao" CHECK (length("orcamento_itens"."descricao") between 1 and 300),
	CONSTRAINT "orcamento_itens_quantidade" CHECK ("orcamento_itens"."quantidade" between 1 and 999),
	CONSTRAINT "orcamento_itens_valor" CHECK ("orcamento_itens"."valor_unitario_centavos" between 0 and 100000000)
);
--> statement-breakpoint
CREATE TABLE "orcamentos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"numero" integer NOT NULL,
	"status" text DEFAULT 'rascunho' NOT NULL,
	"validade_ate" date NOT NULL,
	"observacoes" text,
	"total_centavos" bigint DEFAULT 0 NOT NULL,
	"criado_por_id" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"alterado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orcamentos_numero_por_cliente" UNIQUE("cliente_id","numero"),
	CONSTRAINT "orcamentos_id_cliente_unico" UNIQUE("id","cliente_id"),
	CONSTRAINT "orcamentos_status_valido" CHECK ("orcamentos"."status" in ('rascunho', 'enviado', 'aprovado', 'recusado')),
	CONSTRAINT "orcamentos_total" CHECK ("orcamentos"."total_centavos" >= 0),
	CONSTRAINT "orcamentos_numero" CHECK ("orcamentos"."numero" >= 1),
	CONSTRAINT "orcamentos_observacoes" CHECK ("orcamentos"."observacoes" is null or length("orcamentos"."observacoes") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "orcamento_itens" ADD CONSTRAINT "orcamento_itens_orcamento_fk" FOREIGN KEY ("orcamento_id","cliente_id") REFERENCES "public"."orcamentos"("id","cliente_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orcamento_itens" ADD CONSTRAINT "orcamento_itens_maquina_fk" FOREIGN KEY ("maquina_id","cliente_id") REFERENCES "public"."maquinas"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orcamentos" ADD CONSTRAINT "orcamentos_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orcamentos" ADD CONSTRAINT "orcamentos_criado_por_id_usuarios_id_fk" FOREIGN KEY ("criado_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orcamento_itens_orcamento_idx" ON "orcamento_itens" USING btree ("orcamento_id","posicao");--> statement-breakpoint
-- ==========================================================================================
-- Upgrade quotes (David, 2026-11-05; docs/superpowers/specs/2026-11-05-nota-e-orcamento-design.md). Team only, with the permission
-- fazer_orcamentos, and only for customers the person sees (a technician only those of the carteira). The customer portal never
-- reaches them. A quote is numbered per customer. Outside the draft nothing but the status changes, and the application never
-- deletes a quote: only the items of a draft.
-- ==========================================================================================
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'orcamento_criado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'orcamento_alterado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'orcamento_status_alterado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'orcamento_pdf_gerado';--> statement-breakpoint

ALTER TABLE orcamentos ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY orcamentos_ler ON orcamentos FOR SELECT
  USING (app_eh_equipe() AND app_tem_permissao('fazer_orcamentos') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
CREATE POLICY orcamentos_gravar ON orcamentos FOR INSERT
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('fazer_orcamentos') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
CREATE POLICY orcamentos_alterar ON orcamentos FOR UPDATE
  USING (app_eh_equipe() AND app_tem_permissao('fazer_orcamentos') AND cliente_id IN (SELECT app_clientes_visiveis()))
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('fazer_orcamentos') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint

ALTER TABLE orcamento_itens ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY orcamento_itens_ler ON orcamento_itens FOR SELECT
  USING (app_eh_equipe() AND app_tem_permissao('fazer_orcamentos') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
CREATE POLICY orcamento_itens_gravar ON orcamento_itens FOR INSERT
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('fazer_orcamentos') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
CREATE POLICY orcamento_itens_alterar ON orcamento_itens FOR UPDATE
  USING (app_eh_equipe() AND app_tem_permissao('fazer_orcamentos') AND cliente_id IN (SELECT app_clientes_visiveis()))
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('fazer_orcamentos') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
CREATE POLICY orcamento_itens_apagar ON orcamento_itens FOR DELETE
  USING (app_eh_equipe() AND app_tem_permissao('fazer_orcamentos') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE ON orcamentos TO glpi_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON orcamento_itens TO glpi_app;--> statement-breakpoint

-- The next number of a quote of the customer. Locks the customer row so two quotes made at the same time never get the same number.
CREATE FUNCTION orcamento_proximo_numero(p_cliente uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v integer;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('fazer_orcamentos')
     OR p_cliente NOT IN (SELECT app_clientes_visiveis()) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM clientes WHERE id = p_cliente FOR UPDATE;
  SELECT coalesce(max(numero), 0) + 1 INTO v FROM orcamentos WHERE cliente_id = p_cliente;
  RETURN v;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION orcamento_proximo_numero(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION orcamento_proximo_numero(uuid) TO glpi_app;--> statement-breakpoint

-- Outside the draft, only the status (and the moment of the change) may change.
CREATE FUNCTION orcamentos_travar_fechado() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status <> 'rascunho' AND (NEW.cliente_id, NEW.numero, NEW.validade_ate, NEW.observacoes, NEW.total_centavos, NEW.criado_por_id, NEW.criado_em)
     IS DISTINCT FROM (OLD.cliente_id, OLD.numero, OLD.validade_ate, OLD.observacoes, OLD.total_centavos, OLD.criado_por_id, OLD.criado_em) THEN
    RAISE EXCEPTION 'orcamento_fechado' USING ERRCODE = '42501';
  END IF;
  IF NEW.cliente_id IS DISTINCT FROM OLD.cliente_id OR NEW.numero IS DISTINCT FROM OLD.numero THEN
    RAISE EXCEPTION 'orcamento_imutavel' USING ERRCODE = '42501';
  END IF;
  NEW.alterado_em := now();
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER orcamentos_travar_fechado BEFORE UPDATE ON orcamentos
FOR EACH ROW EXECUTE FUNCTION orcamentos_travar_fechado();--> statement-breakpoint

-- The items of a quote change only while it is a draft. SECURITY DEFINER to read the status whatever the caller sees.
CREATE FUNCTION orcamento_itens_so_no_rascunho() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_status text;
BEGIN
  SELECT status INTO v_status FROM orcamentos WHERE id = coalesce(NEW.orcamento_id, OLD.orcamento_id);
  IF v_status IS DISTINCT FROM 'rascunho' THEN
    RAISE EXCEPTION 'orcamento_fechado' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER orcamento_itens_so_no_rascunho BEFORE INSERT OR UPDATE OR DELETE ON orcamento_itens
FOR EACH ROW EXECUTE FUNCTION orcamento_itens_so_no_rascunho();
