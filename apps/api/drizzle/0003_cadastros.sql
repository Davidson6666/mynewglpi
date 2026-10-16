CREATE TYPE "public"."status_agente" AS ENUM('sem_agente');--> statement-breakpoint
CREATE TYPE "public"."tipo_contrato" AS ENUM('avulso', 'mensal', 'por_horas');--> statement-breakpoint
CREATE TYPE "public"."tipo_evento_maquina" AS ENUM('maquina_criada', 'maquina_desativada', 'maquina_reativada', 'troca_usuario', 'troca_anydesk', 'troca_sistema', 'troca_ip', 'troca_hardware', 'instalacao_agente', 'revogacao_agente');--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'cliente_criado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'cliente_alterado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'cliente_desativado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'cliente_reativado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'unidade_criada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'unidade_alterada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'unidade_desativada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'unidade_reativada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'setor_criado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'setor_alterado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'setor_desativado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'setor_reativado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'maquina_criada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'maquina_alterada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'maquina_desativada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'maquina_reativada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'contrato_criado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'contrato_alterado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'contrato_desativado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'contrato_reativado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'carteira_alterada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'unidades_usuario_alteradas';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'importacao_realizada';--> statement-breakpoint
CREATE TABLE "contratos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"tipo" "tipo_contrato" NOT NULL,
	"horas_incluidas" numeric(7, 2),
	"inicio" date NOT NULL,
	"fim" date,
	"ativo" boolean DEFAULT true NOT NULL,
	CONSTRAINT "contratos_periodo" CHECK ("contratos"."fim" is null or "contratos"."fim" >= "contratos"."inicio"),
	CONSTRAINT "contratos_horas" CHECK ("contratos"."horas_incluidas" is null or "contratos"."horas_incluidas" >= 0)
);
--> statement-breakpoint
CREATE TABLE "eventos_maquina" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"maquina_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"autor_id" uuid,
	"tipo" "tipo_evento_maquina" NOT NULL,
	"dados_anteriores" jsonb,
	"dados_novos" jsonb,
	"ocorrido_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "maquina_tags" (
	"maquina_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	CONSTRAINT "maquina_tags_maquina_id_tag_id_pk" PRIMARY KEY("maquina_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "maquinas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"setor_id" uuid,
	"nome" text NOT NULL,
	"patrimonio" text,
	"serial" text,
	"usuario_atual" text,
	"sistema_operacional" text,
	"ip_interno" text,
	"anydesk_id" text,
	"status_agente" "status_agente" DEFAULT 'sem_agente' NOT NULL,
	"ultimo_contato_em" timestamp with time zone,
	"garantia_ate" date,
	"nota_fiscal" text,
	"ativo" boolean DEFAULT true NOT NULL,
	CONSTRAINT "maquinas_id_cliente_unico" UNIQUE("id","cliente_id"),
	CONSTRAINT "maquinas_patrimonio_cliente_unico" UNIQUE("cliente_id","patrimonio"),
	CONSTRAINT "maquinas_serial_cliente_unico" UNIQUE("cliente_id","serial")
);
--> statement-breakpoint
CREATE TABLE "setores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"ativo" boolean DEFAULT true NOT NULL,
	CONSTRAINT "setores_id_unidade_cliente_unico" UNIQUE("id","unidade_id","cliente_id")
);
--> statement-breakpoint
CREATE TABLE "tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"ativo" boolean DEFAULT true NOT NULL,
	CONSTRAINT "tags_id_cliente_unico" UNIQUE("id","cliente_id")
);
--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "codigo_cliente" text;--> statement-breakpoint
-- Existing customers get a provisional code (the store can change it on screen).
UPDATE "clientes" SET "codigo_cliente" = 'C' || upper(substr(replace("id"::text, '-', ''), 1, 8)) WHERE "codigo_cliente" IS NULL;--> statement-breakpoint
ALTER TABLE "clientes" ALTER COLUMN "codigo_cliente" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "unidades" ADD COLUMN "ativo" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "contratos" ADD CONSTRAINT "contratos_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_maquina" ADD CONSTRAINT "eventos_maquina_autor_id_usuarios_id_fk" FOREIGN KEY ("autor_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_maquina" ADD CONSTRAINT "eventos_maquina_maquina_fk" FOREIGN KEY ("maquina_id","cliente_id") REFERENCES "public"."maquinas"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maquina_tags" ADD CONSTRAINT "maquina_tags_maquina_fk" FOREIGN KEY ("maquina_id","cliente_id") REFERENCES "public"."maquinas"("id","cliente_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maquina_tags" ADD CONSTRAINT "maquina_tags_tag_fk" FOREIGN KEY ("tag_id","cliente_id") REFERENCES "public"."tags"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maquinas" ADD CONSTRAINT "maquinas_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maquinas" ADD CONSTRAINT "maquinas_unidade_fk" FOREIGN KEY ("unidade_id","cliente_id") REFERENCES "public"."unidades"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maquinas" ADD CONSTRAINT "maquinas_setor_fk" FOREIGN KEY ("setor_id","unidade_id","cliente_id") REFERENCES "public"."setores"("id","unidade_id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "setores" ADD CONSTRAINT "setores_unidade_fk" FOREIGN KEY ("unidade_id","cliente_id") REFERENCES "public"."unidades"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tags" ADD CONSTRAINT "tags_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contratos_cliente_idx" ON "contratos" USING btree ("cliente_id");--> statement-breakpoint
CREATE INDEX "eventos_maquina_maquina_idx" ON "eventos_maquina" USING btree ("maquina_id","ocorrido_em");--> statement-breakpoint
CREATE INDEX "maquinas_cliente_idx" ON "maquinas" USING btree ("cliente_id");--> statement-breakpoint
CREATE INDEX "maquinas_unidade_idx" ON "maquinas" USING btree ("unidade_id");--> statement-breakpoint
CREATE INDEX "maquinas_nome_trgm" ON "maquinas" USING gin ("nome" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "maquinas_usuario_atual_trgm" ON "maquinas" USING gin ("usuario_atual" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "maquinas_serial_trgm" ON "maquinas" USING gin ("serial" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "maquinas_patrimonio_trgm" ON "maquinas" USING gin ("patrimonio" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "maquinas_ip_trgm" ON "maquinas" USING gin ("ip_interno" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "maquinas_anydesk_trgm" ON "maquinas" USING gin ("anydesk_id" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "setores_unidade_idx" ON "setores" USING btree ("unidade_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tags_nome_cliente_unico" ON "tags" USING btree ("cliente_id",lower("nome"));--> statement-breakpoint
CREATE INDEX "clientes_razao_social_trgm" ON "clientes" USING gin ("razao_social" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "clientes_nome_fantasia_trgm" ON "clientes" USING gin ("nome_fantasia" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "clientes_codigo_trgm" ON "clientes" USING gin ("codigo_cliente" gin_trgm_ops);--> statement-breakpoint
ALTER TABLE "clientes" ADD CONSTRAINT "clientes_codigo_cliente_unique" UNIQUE("codigo_cliente");--> statement-breakpoint
ALTER TABLE "clientes" ADD CONSTRAINT "clientes_codigo_formato" CHECK ("clientes"."codigo_cliente" ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$');--> statement-breakpoint
ALTER TABLE "clientes" ADD CONSTRAINT "clientes_cnpj_formato" CHECK ("clientes"."cnpj" ~ '^[0-9]{14}$');