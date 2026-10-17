CREATE TYPE "public"."status_solicitacao_lgpd" AS ENUM('aberta', 'em_andamento', 'concluida');--> statement-breakpoint
CREATE TYPE "public"."status_verificacao_anexo" AS ENUM('pendente', 'aprovado', 'bloqueado');--> statement-breakpoint
CREATE TYPE "public"."tipo_solicitacao_lgpd" AS ENUM('copia', 'exclusao');--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'chamado_aberto';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'chamado_comentado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'chamado_confirmado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'chamado_reaberto';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'anexo_enviado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'anexo_baixado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'solicitacao_lgpd_criada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'solicitacao_lgpd_atualizada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'consentimento_whatsapp_dado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'consentimento_whatsapp_retirado';--> statement-breakpoint
ALTER TYPE "public"."tipo_notificacao" ADD VALUE 'status_alterado';--> statement-breakpoint
ALTER TYPE "public"."tipo_notificacao" ADD VALUE 'reaberto';--> statement-breakpoint
ALTER TYPE "public"."tipo_notificacao" ADD VALUE 'solicitacao_lgpd';--> statement-breakpoint
CREATE TABLE "chamado_anexos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chamado_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"enviado_por_id" uuid NOT NULL,
	"nome_original" text NOT NULL,
	"arquivo_storage_key" uuid DEFAULT gen_random_uuid() NOT NULL,
	"tipo_mime" text NOT NULL,
	"tamanho" integer NOT NULL,
	"status_verificacao" "status_verificacao_anexo" DEFAULT 'pendente' NOT NULL,
	"motivo_bloqueio" text,
	"metadados_removidos_em" timestamp with time zone NOT NULL,
	"verificado_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chamado_anexos_arquivo_storage_key_unique" UNIQUE("arquivo_storage_key"),
	CONSTRAINT "chamado_anexos_tipo_mime" CHECK ("chamado_anexos"."tipo_mime" in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
	CONSTRAINT "chamado_anexos_tamanho" CHECK ("chamado_anexos"."tamanho" > 0),
	CONSTRAINT "chamado_anexos_nome" CHECK (length("chamado_anexos"."nome_original") between 1 and 255),
	CONSTRAINT "chamado_anexos_verificacao" CHECK (("chamado_anexos"."status_verificacao" = 'pendente' and "chamado_anexos"."verificado_em" is null and "chamado_anexos"."motivo_bloqueio" is null) or ("chamado_anexos"."status_verificacao" = 'aprovado' and "chamado_anexos"."verificado_em" is not null and "chamado_anexos"."motivo_bloqueio" is null) or ("chamado_anexos"."status_verificacao" = 'bloqueado' and "chamado_anexos"."verificado_em" is not null and length("chamado_anexos"."motivo_bloqueio") between 1 and 200))
);
--> statement-breakpoint
CREATE TABLE "solicitacoes_lgpd" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"tipo" "tipo_solicitacao_lgpd" NOT NULL,
	"status" "status_solicitacao_lgpd" DEFAULT 'aberta' NOT NULL,
	"criada_em" timestamp with time zone DEFAULT now() NOT NULL,
	"concluida_em" timestamp with time zone,
	"observacoes_internas" text,
	CONSTRAINT "solicitacoes_lgpd_conclusao" CHECK (("solicitacoes_lgpd"."status" = 'concluida') = ("solicitacoes_lgpd"."concluida_em" is not null))
);
--> statement-breakpoint
ALTER TABLE "convites" ADD COLUMN "unidade_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "usuarios" ADD COLUMN "consentimento_whatsapp_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "usuarios" ADD COLUMN "consentimento_whatsapp_retirado_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chamado_anexos" ADD CONSTRAINT "chamado_anexos_enviado_por_id_usuarios_id_fk" FOREIGN KEY ("enviado_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chamado_anexos" ADD CONSTRAINT "chamado_anexos_chamado_fk" FOREIGN KEY ("chamado_id","cliente_id") REFERENCES "public"."chamados"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "solicitacoes_lgpd" ADD CONSTRAINT "solicitacoes_lgpd_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "solicitacoes_lgpd" ADD CONSTRAINT "solicitacoes_lgpd_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chamado_anexos_chamado_idx" ON "chamado_anexos" USING btree ("chamado_id");--> statement-breakpoint
CREATE INDEX "chamado_anexos_pendentes_idx" ON "chamado_anexos" USING btree ("criado_em") WHERE "chamado_anexos"."status_verificacao" = 'pendente';--> statement-breakpoint
CREATE INDEX "solicitacoes_lgpd_cliente_idx" ON "solicitacoes_lgpd" USING btree ("cliente_id","criada_em");--> statement-breakpoint
ALTER TABLE "convites" ADD CONSTRAINT "convites_unidades_so_cliente" CHECK ("convites"."cliente_id" is not null or cardinality("convites"."unidade_ids") = 0);--> statement-breakpoint
ALTER TABLE "usuarios" ADD CONSTRAINT "usuarios_consentimento_whatsapp" CHECK (("usuarios"."tipo" = 'cliente' or ("usuarios"."consentimento_whatsapp_em" is null and "usuarios"."consentimento_whatsapp_retirado_em" is null)) and ("usuarios"."consentimento_whatsapp_retirado_em" is null or ("usuarios"."consentimento_whatsapp_em" is not null and "usuarios"."consentimento_whatsapp_retirado_em" >= "usuarios"."consentimento_whatsapp_em")));