CREATE TABLE "maquina_qr" (
	"maquina_id" uuid PRIMARY KEY NOT NULL,
	"cliente_id" uuid NOT NULL,
	"token" text NOT NULL,
	"versao" integer DEFAULT 1 NOT NULL,
	"gerado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"gerado_por_id" uuid NOT NULL,
	CONSTRAINT "maquina_qr_token_unique" UNIQUE("token"),
	CONSTRAINT "maquina_qr_token_formato" CHECK ("maquina_qr"."token" ~ '^[A-Za-z0-9_-]{22}$')
);
--> statement-breakpoint
ALTER TABLE "maquina_qr" ADD CONSTRAINT "maquina_qr_gerado_por_id_usuarios_id_fk" FOREIGN KEY ("gerado_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maquina_qr" ADD CONSTRAINT "maquina_qr_maquina_fk" FOREIGN KEY ("maquina_id","cliente_id") REFERENCES "public"."maquinas"("id","cliente_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- ==========================================================================================
-- Stage 6 (docs/etapa-6.md, "QR code por máquina"; D7).
--  - The token of the printed code stands for the machine and can be replaced; an old token matches nothing.
--  - The team that may edit machines (for the customers it sees) makes and replaces it.
--  - Whoever reads a row reads it only for a machine they may see: the team by portfolio, a customer user by their released units (a
--    machine that still waits for approval is invisible to customers). So looking a token up gives the same answer as an unknown token
--    for anyone who may not see the machine.
-- ==========================================================================================

ALTER TABLE maquina_qr ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY maquina_qr_ler ON maquina_qr FOR SELECT
  USING (
    (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()))
    OR (app_usuario_tipo() = 'cliente' AND maquina_id IN (SELECT id FROM maquinas))
  );
--> statement-breakpoint
CREATE POLICY maquina_qr_criar ON maquina_qr FOR INSERT
  WITH CHECK (
    app_eh_equipe() AND (app_tem_permissao('editar_maquinas') OR app_tem_permissao('cadastrar_maquinas'))
    AND cliente_id IN (SELECT app_clientes_visiveis())
    AND gerado_por_id = app_usuario_id()
  );
--> statement-breakpoint
CREATE POLICY maquina_qr_trocar ON maquina_qr FOR UPDATE
  USING (
    app_eh_equipe() AND (app_tem_permissao('editar_maquinas') OR app_tem_permissao('cadastrar_maquinas'))
    AND cliente_id IN (SELECT app_clientes_visiveis())
  )
  WITH CHECK (gerado_por_id = app_usuario_id());
--> statement-breakpoint

GRANT SELECT, INSERT ON maquina_qr TO glpi_app;
--> statement-breakpoint
GRANT UPDATE (token, versao, gerado_em, gerado_por_id) ON maquina_qr TO glpi_app;
