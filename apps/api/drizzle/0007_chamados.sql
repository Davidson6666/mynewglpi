CREATE TYPE "public"."canal_notificacao" AS ENUM('painel', 'telegram', 'email', 'push', 'whatsapp');--> statement-breakpoint
CREATE TYPE "public"."contagem_sla" AS ENUM('corrido', 'expediente');--> statement-breakpoint
CREATE TYPE "public"."modo_acesso" AS ENUM('com_confirmacao', 'nao_atendido');--> statement-breakpoint
CREATE TYPE "public"."motivo_pausa" AS ENUM('aguardando_cliente', 'aguardando_peca', 'visita_agendada');--> statement-breakpoint
CREATE TYPE "public"."resultado_sessao" AS ENUM('tentativa', 'concluida', 'cancelada', 'nao_conectou');--> statement-breakpoint
CREATE TYPE "public"."status_chamado" AS ENUM('aberto', 'em_atendimento', 'aguardando_cliente', 'aguardando_peca', 'visita_agendada', 'resolvido', 'fechado');--> statement-breakpoint
CREATE TYPE "public"."status_notificacao" AS ENUM('pendente', 'enviada', 'falhou');--> statement-breakpoint
CREATE TYPE "public"."tipo_evento_chamado" AS ENUM('aberto', 'status_alterado', 'assumido', 'atribuido', 'urgencia_confirmada', 'urgencia_alterada', 'primeiro_atendimento', 'comentario', 'visita_registrada', 'sessao_iniciada', 'sessao_encerrada', 'modo_acesso_alterado', 'resolvido', 'confirmado', 'fechado_automaticamente', 'reaberto', 'reaberto_como_novo', 'sla_alerta', 'sla_estourado', 'escalonado', 'correcao');--> statement-breakpoint
CREATE TYPE "public"."tipo_feriado" AS ENUM('fechado', 'horario_reduzido');--> statement-breakpoint
CREATE TYPE "public"."tipo_notificacao" AS ENUM('chamado_novo', 'chamado_critico', 'sla_alerta', 'sla_estourado', 'escalonamento', 'comentario', 'atribuido', 'envio_falhou');--> statement-breakpoint
CREATE TYPE "public"."urgencia" AS ENUM('critica', 'alta', 'media', 'baixa');--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'dado_sensivel_visualizado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'acesso_negado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'feriado_criado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'feriado_removido';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'expediente_alterado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'politica_sla_alterada';--> statement-breakpoint
CREATE TABLE "categorias" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid,
	"nome" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chamado_comentarios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chamado_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"autor_id" uuid NOT NULL,
	"texto" text NOT NULL,
	"interno" boolean DEFAULT true NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chamado_eventos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chamado_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"tipo" "tipo_evento_chamado" NOT NULL,
	"autor_id" uuid,
	"dados" jsonb,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chamados" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"numero" integer DEFAULT 0 NOT NULL,
	"cliente_id" uuid NOT NULL,
	"unidade_id" uuid,
	"setor_id" uuid,
	"maquina_id" uuid,
	"solicitante_id" uuid,
	"solicitante_nome" text,
	"titulo" text NOT NULL,
	"descricao" text NOT NULL,
	"urgencia_declarada" "urgencia" NOT NULL,
	"urgencia_confirmada" "urgencia",
	"categoria_id" uuid,
	"status" "status_chamado" DEFAULT 'aberto' NOT NULL,
	"responsavel_id" uuid,
	"aberto_em" timestamp with time zone DEFAULT now() NOT NULL,
	"primeiro_atendimento_em" timestamp with time zone,
	"prazo_primeiro_atendimento" timestamp with time zone NOT NULL,
	"prazo_resolucao" timestamp with time zone,
	"resolvido_em" timestamp with time zone,
	"prazo_confirmacao" timestamp with time zone,
	"fechado_em" timestamp with time zone,
	"resumo_solucao" text,
	"reaberturas" integer DEFAULT 0 NOT NULL,
	"chamado_origem_id" uuid,
	CONSTRAINT "chamados_id_cliente_unico" UNIQUE("id","cliente_id"),
	CONSTRAINT "chamados_numero_cliente_unico" UNIQUE("cliente_id","numero"),
	CONSTRAINT "chamados_setor_exige_unidade" CHECK ("chamados"."setor_id" is null or "chamados"."unidade_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "feriados" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"data" date NOT NULL,
	"descricao" text NOT NULL,
	"tipo" "tipo_feriado" NOT NULL,
	"horario_inicio" time,
	"horario_fim" time,
	CONSTRAINT "feriados_data_unique" UNIQUE("data"),
	CONSTRAINT "feriados_horario" CHECK (("feriados"."tipo" = 'fechado' and "feriados"."horario_inicio" is null and "feriados"."horario_fim" is null) or ("feriados"."tipo" = 'horario_reduzido' and "feriados"."horario_fim" > "feriados"."horario_inicio"))
);
--> statement-breakpoint
CREATE TABLE "horarios_expediente" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dia_semana" smallint NOT NULL,
	"inicio" time NOT NULL,
	"fim" time NOT NULL,
	"pausa_inicio" time,
	"pausa_fim" time,
	CONSTRAINT "horarios_expediente_dia_semana_unique" UNIQUE("dia_semana"),
	CONSTRAINT "horarios_expediente_valores" CHECK ("horarios_expediente"."dia_semana" between 0 and 6 and "horarios_expediente"."fim" > "horarios_expediente"."inicio"),
	CONSTRAINT "horarios_expediente_pausa" CHECK (("horarios_expediente"."pausa_inicio" is null and "horarios_expediente"."pausa_fim" is null) or ("horarios_expediente"."pausa_inicio" > "horarios_expediente"."inicio" and "horarios_expediente"."pausa_fim" > "horarios_expediente"."pausa_inicio" and "horarios_expediente"."pausa_fim" < "horarios_expediente"."fim"))
);
--> statement-breakpoint
CREATE TABLE "notificacao_envios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"notificacao_id" uuid NOT NULL,
	"tentativa" integer NOT NULL,
	"sucesso" boolean NOT NULL,
	"erro" text,
	"ocorrido_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notificacoes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"destinatario_id" uuid,
	"cliente_id" uuid,
	"canal" "canal_notificacao" NOT NULL,
	"tipo" "tipo_notificacao" NOT NULL,
	"referencia_id" uuid,
	"status" "status_notificacao" DEFAULT 'pendente' NOT NULL,
	"tentativas" integer DEFAULT 0 NOT NULL,
	"proxima_tentativa_em" timestamp with time zone,
	"criada_em" timestamp with time zone DEFAULT now() NOT NULL,
	"enviada_em" timestamp with time zone,
	"lida_em" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "pausas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chamado_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"motivo" "motivo_pausa" NOT NULL,
	"inicio" timestamp with time zone DEFAULT now() NOT NULL,
	"fim" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "politicas_sla" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid,
	"urgencia" "urgencia" NOT NULL,
	"prazo_resposta_min" integer NOT NULL,
	"prazo_resolucao_min" integer NOT NULL,
	"resolucao_contagem" "contagem_sla" NOT NULL,
	"alerta_percentual" smallint DEFAULT 80 NOT NULL,
	"escalar_sem_responsavel_min" integer,
	CONSTRAINT "politicas_sla_valores" CHECK ("politicas_sla"."prazo_resposta_min" > 0 and "politicas_sla"."prazo_resolucao_min" > 0 and "politicas_sla"."alerta_percentual" between 1 and 99)
);
--> statement-breakpoint
CREATE TABLE "sessoes_remotas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chamado_id" uuid NOT NULL,
	"maquina_id" uuid NOT NULL,
	"tecnico_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"modo" "modo_acesso" NOT NULL,
	"pessoa_aceitou_nome" text,
	"iniciada_em" timestamp with time zone DEFAULT now() NOT NULL,
	"encerrada_em" timestamp with time zone,
	"resultado" "resultado_sessao" DEFAULT 'tentativa' NOT NULL,
	"confirmada_pelo_agente" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "visitas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chamado_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"tecnico_id" uuid NOT NULL,
	"agendada_para" timestamp with time zone,
	"saida_em" timestamp with time zone,
	"chegada_em" timestamp with time zone,
	"retorno_em" timestamp with time zone,
	"observacoes" text
);
--> statement-breakpoint
ALTER TABLE "maquinas" ADD COLUMN "modo_acesso_padrao" "modo_acesso" DEFAULT 'com_confirmacao' NOT NULL;--> statement-breakpoint
ALTER TABLE "categorias" ADD CONSTRAINT "categorias_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chamado_comentarios" ADD CONSTRAINT "chamado_comentarios_autor_id_usuarios_id_fk" FOREIGN KEY ("autor_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chamado_comentarios" ADD CONSTRAINT "chamado_comentarios_chamado_fk" FOREIGN KEY ("chamado_id","cliente_id") REFERENCES "public"."chamados"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chamado_eventos" ADD CONSTRAINT "chamado_eventos_autor_id_usuarios_id_fk" FOREIGN KEY ("autor_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chamado_eventos" ADD CONSTRAINT "chamado_eventos_chamado_fk" FOREIGN KEY ("chamado_id","cliente_id") REFERENCES "public"."chamados"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chamados" ADD CONSTRAINT "chamados_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chamados" ADD CONSTRAINT "chamados_categoria_id_categorias_id_fk" FOREIGN KEY ("categoria_id") REFERENCES "public"."categorias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chamados" ADD CONSTRAINT "chamados_responsavel_id_usuarios_id_fk" FOREIGN KEY ("responsavel_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chamados" ADD CONSTRAINT "chamados_unidade_fk" FOREIGN KEY ("unidade_id","cliente_id") REFERENCES "public"."unidades"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chamados" ADD CONSTRAINT "chamados_setor_fk" FOREIGN KEY ("setor_id","unidade_id","cliente_id") REFERENCES "public"."setores"("id","unidade_id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chamados" ADD CONSTRAINT "chamados_maquina_fk" FOREIGN KEY ("maquina_id","cliente_id") REFERENCES "public"."maquinas"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chamados" ADD CONSTRAINT "chamados_solicitante_fk" FOREIGN KEY ("solicitante_id","cliente_id") REFERENCES "public"."usuario_cliente"("usuario_id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chamados" ADD CONSTRAINT "chamados_origem_fk" FOREIGN KEY ("chamado_origem_id","cliente_id") REFERENCES "public"."chamados"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notificacao_envios" ADD CONSTRAINT "notificacao_envios_notificacao_id_notificacoes_id_fk" FOREIGN KEY ("notificacao_id") REFERENCES "public"."notificacoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notificacoes" ADD CONSTRAINT "notificacoes_destinatario_id_usuarios_id_fk" FOREIGN KEY ("destinatario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notificacoes" ADD CONSTRAINT "notificacoes_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pausas" ADD CONSTRAINT "pausas_chamado_fk" FOREIGN KEY ("chamado_id","cliente_id") REFERENCES "public"."chamados"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "politicas_sla" ADD CONSTRAINT "politicas_sla_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessoes_remotas" ADD CONSTRAINT "sessoes_remotas_tecnico_id_usuarios_id_fk" FOREIGN KEY ("tecnico_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessoes_remotas" ADD CONSTRAINT "sessoes_remotas_chamado_fk" FOREIGN KEY ("chamado_id","cliente_id") REFERENCES "public"."chamados"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessoes_remotas" ADD CONSTRAINT "sessoes_remotas_maquina_fk" FOREIGN KEY ("maquina_id","cliente_id") REFERENCES "public"."maquinas"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visitas" ADD CONSTRAINT "visitas_tecnico_id_usuarios_id_fk" FOREIGN KEY ("tecnico_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visitas" ADD CONSTRAINT "visitas_chamado_fk" FOREIGN KEY ("chamado_id","cliente_id") REFERENCES "public"."chamados"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chamado_comentarios_chamado_idx" ON "chamado_comentarios" USING btree ("chamado_id","criado_em");--> statement-breakpoint
CREATE INDEX "chamado_eventos_chamado_idx" ON "chamado_eventos" USING btree ("chamado_id","criado_em");--> statement-breakpoint
CREATE INDEX "chamados_status_idx" ON "chamados" USING btree ("status");--> statement-breakpoint
CREATE INDEX "chamados_responsavel_idx" ON "chamados" USING btree ("responsavel_id");--> statement-breakpoint
CREATE INDEX "chamados_maquina_idx" ON "chamados" USING btree ("maquina_id");--> statement-breakpoint
CREATE INDEX "chamados_titulo_trgm" ON "chamados" USING gin ("titulo" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "notificacoes_destinatario_idx" ON "notificacoes" USING btree ("destinatario_id","lida_em");--> statement-breakpoint
CREATE INDEX "notificacoes_fila_idx" ON "notificacoes" USING btree ("status","proxima_tentativa_em");--> statement-breakpoint
CREATE INDEX "pausas_chamado_idx" ON "pausas" USING btree ("chamado_id");--> statement-breakpoint
CREATE UNIQUE INDEX "politicas_sla_cliente_urgencia_unico" ON "politicas_sla" USING btree (coalesce("cliente_id", '00000000-0000-0000-0000-000000000000'::uuid),"urgencia");--> statement-breakpoint
CREATE INDEX "sessoes_remotas_chamado_idx" ON "sessoes_remotas" USING btree ("chamado_id");