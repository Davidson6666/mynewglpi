CREATE TYPE "public"."acao_auditoria" AS ENUM('login_sucesso', 'login_falha', 'login_bloqueado', 'logout', 'mfa_ativado', 'convite_criado', 'convite_aceito', 'usuario_desativado', 'usuario_reativado', 'perfis_alterados', 'permissoes_alteradas', 'acesso_redefinido', 'senha_redefinida');--> statement-breakpoint
CREATE TYPE "public"."tipo_usuario" AS ENUM('equipe', 'cliente');--> statement-breakpoint
CREATE TABLE "auditoria" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"usuario_id" uuid,
	"acao" "acao_auditoria" NOT NULL,
	"entidade" text,
	"entidade_id" uuid,
	"cliente_id" uuid,
	"ip" "inet",
	"detalhes" jsonb,
	"ocorrido_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clientes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"razao_social" text NOT NULL,
	"nome_fantasia" text,
	"cnpj" varchar(14),
	"endereco" text,
	"contrato_id" uuid,
	"observacoes_internas" text,
	"ativo" boolean DEFAULT true NOT NULL,
	CONSTRAINT "clientes_cnpj_unique" UNIQUE("cnpj")
);
--> statement-breakpoint
CREATE TABLE "convites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"cliente_id" uuid,
	"perfil_id" uuid NOT NULL,
	"criado_por_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"expira_em" timestamp with time zone NOT NULL,
	"usado_em" timestamp with time zone,
	CONSTRAINT "convites_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "convites_email_minusculo" CHECK ("convites"."email" = lower("convites"."email"))
);
--> statement-breakpoint
CREATE TABLE "perfil_permissoes" (
	"perfil_id" uuid NOT NULL,
	"permissao_id" uuid NOT NULL,
	CONSTRAINT "perfil_permissoes_perfil_id_permissao_id_pk" PRIMARY KEY("perfil_id","permissao_id")
);
--> statement-breakpoint
CREATE TABLE "perfis" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"codigo" text NOT NULL,
	"nome" text NOT NULL,
	CONSTRAINT "perfis_codigo_unique" UNIQUE("codigo")
);
--> statement-breakpoint
CREATE TABLE "permissoes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"codigo" text NOT NULL,
	CONSTRAINT "permissoes_codigo_unique" UNIQUE("codigo")
);
--> statement-breakpoint
CREATE TABLE "redefinicoes_senha" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"usuario_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"criada_em" timestamp with time zone DEFAULT now() NOT NULL,
	"expira_em" timestamp with time zone NOT NULL,
	"usado_em" timestamp with time zone,
	CONSTRAINT "redefinicoes_senha_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "sessoes_login" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"usuario_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"dispositivo" text NOT NULL,
	"ip" "inet",
	"criada_em" timestamp with time zone DEFAULT now() NOT NULL,
	"ultima_atividade_em" timestamp with time zone DEFAULT now() NOT NULL,
	"expira_em" timestamp with time zone NOT NULL,
	"revogada_em" timestamp with time zone,
	CONSTRAINT "sessoes_login_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "tentativas_login" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"ip" "inet",
	"ocorrida_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "unidades" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"endereco" text,
	"responsavel_local" text,
	CONSTRAINT "unidades_id_cliente_unico" UNIQUE("id","cliente_id")
);
--> statement-breakpoint
CREATE TABLE "usuario_carteira" (
	"usuario_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	CONSTRAINT "usuario_carteira_usuario_id_cliente_id_pk" PRIMARY KEY("usuario_id","cliente_id")
);
--> statement-breakpoint
CREATE TABLE "usuario_cliente" (
	"usuario_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"e_gestor_do_cliente" boolean DEFAULT false NOT NULL,
	CONSTRAINT "usuario_cliente_usuario_id_cliente_id_pk" PRIMARY KEY("usuario_id","cliente_id")
);
--> statement-breakpoint
CREATE TABLE "usuario_cliente_unidades" (
	"usuario_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	CONSTRAINT "usuario_cliente_unidades_usuario_id_unidade_id_pk" PRIMARY KEY("usuario_id","unidade_id")
);
--> statement-breakpoint
CREATE TABLE "usuario_perfis" (
	"usuario_id" uuid NOT NULL,
	"perfil_id" uuid NOT NULL,
	CONSTRAINT "usuario_perfis_usuario_id_perfil_id_pk" PRIMARY KEY("usuario_id","perfil_id")
);
--> statement-breakpoint
CREATE TABLE "usuario_permissoes" (
	"usuario_id" uuid NOT NULL,
	"permissao_id" uuid NOT NULL,
	"concedida" boolean NOT NULL,
	CONSTRAINT "usuario_permissoes_usuario_id_permissao_id_pk" PRIMARY KEY("usuario_id","permissao_id")
);
--> statement-breakpoint
CREATE TABLE "usuarios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nome" text NOT NULL,
	"email" text NOT NULL,
	"senha_hash" text NOT NULL,
	"tipo" "tipo_usuario" NOT NULL,
	"ativo" boolean DEFAULT true NOT NULL,
	"mfa_ativo" boolean DEFAULT false NOT NULL,
	"mfa_segredo" text,
	"ultimo_login_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usuarios_email_unique" UNIQUE("email"),
	CONSTRAINT "usuarios_email_minusculo" CHECK ("usuarios"."email" = lower("usuarios"."email"))
);
--> statement-breakpoint
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "convites" ADD CONSTRAINT "convites_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "convites" ADD CONSTRAINT "convites_perfil_id_perfis_id_fk" FOREIGN KEY ("perfil_id") REFERENCES "public"."perfis"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "convites" ADD CONSTRAINT "convites_criado_por_id_usuarios_id_fk" FOREIGN KEY ("criado_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "perfil_permissoes" ADD CONSTRAINT "perfil_permissoes_perfil_id_perfis_id_fk" FOREIGN KEY ("perfil_id") REFERENCES "public"."perfis"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "perfil_permissoes" ADD CONSTRAINT "perfil_permissoes_permissao_id_permissoes_id_fk" FOREIGN KEY ("permissao_id") REFERENCES "public"."permissoes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "redefinicoes_senha" ADD CONSTRAINT "redefinicoes_senha_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessoes_login" ADD CONSTRAINT "sessoes_login_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unidades" ADD CONSTRAINT "unidades_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuario_carteira" ADD CONSTRAINT "usuario_carteira_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuario_carteira" ADD CONSTRAINT "usuario_carteira_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuario_cliente" ADD CONSTRAINT "usuario_cliente_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuario_cliente" ADD CONSTRAINT "usuario_cliente_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuario_cliente_unidades" ADD CONSTRAINT "usuario_cliente_unidades_vinculo_fk" FOREIGN KEY ("usuario_id","cliente_id") REFERENCES "public"."usuario_cliente"("usuario_id","cliente_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuario_cliente_unidades" ADD CONSTRAINT "usuario_cliente_unidades_unidade_fk" FOREIGN KEY ("unidade_id","cliente_id") REFERENCES "public"."unidades"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuario_perfis" ADD CONSTRAINT "usuario_perfis_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuario_perfis" ADD CONSTRAINT "usuario_perfis_perfil_id_perfis_id_fk" FOREIGN KEY ("perfil_id") REFERENCES "public"."perfis"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuario_permissoes" ADD CONSTRAINT "usuario_permissoes_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuario_permissoes" ADD CONSTRAINT "usuario_permissoes_permissao_id_permissoes_id_fk" FOREIGN KEY ("permissao_id") REFERENCES "public"."permissoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auditoria_ocorrido_idx" ON "auditoria" USING btree ("ocorrido_em");--> statement-breakpoint
CREATE INDEX "auditoria_cliente_idx" ON "auditoria" USING btree ("cliente_id");--> statement-breakpoint
CREATE INDEX "sessoes_login_usuario_idx" ON "sessoes_login" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "tentativas_login_email_idx" ON "tentativas_login" USING btree ("email","ocorrida_em");--> statement-breakpoint
CREATE INDEX "tentativas_login_ip_idx" ON "tentativas_login" USING btree ("ip","ocorrida_em");--> statement-breakpoint
CREATE INDEX "unidades_cliente_idx" ON "unidades" USING btree ("cliente_id");--> statement-breakpoint
CREATE INDEX "usuario_cliente_cliente_idx" ON "usuario_cliente" USING btree ("cliente_id");