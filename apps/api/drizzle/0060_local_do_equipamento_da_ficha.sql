-- ==========================================================================================
-- The place of the network equipment of the customer sheet (David, 2026-11-14; docs/superpowers/specs/2026-11-14-mapa-de-rede-design.md):
-- optional unit and sector, so the "Rede" tab can say which switch is in which sector. Both point to the SAME customer by composite keys
-- (a unit or a sector of another customer is refused by the database), and a sector needs its unit. No place = "sem local definido".
-- ==========================================================================================
ALTER TABLE "ficha_ativos" ADD COLUMN "unidade_id" uuid;--> statement-breakpoint
ALTER TABLE "ficha_ativos" ADD COLUMN "setor_id" uuid;--> statement-breakpoint
ALTER TABLE "ficha_ativos" ADD CONSTRAINT "ficha_ativos_unidade_fk" FOREIGN KEY ("unidade_id","cliente_id") REFERENCES "public"."unidades"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ficha_ativos" ADD CONSTRAINT "ficha_ativos_setor_fk" FOREIGN KEY ("setor_id","unidade_id","cliente_id") REFERENCES "public"."setores"("id","unidade_id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ficha_ativos" ADD CONSTRAINT "ficha_ativos_setor_com_unidade" CHECK ("ficha_ativos"."setor_id" IS NULL OR "ficha_ativos"."unidade_id" IS NOT NULL);--> statement-breakpoint
CREATE INDEX "ficha_ativos_unidade_idx" ON "ficha_ativos" USING btree ("cliente_id","unidade_id");--> statement-breakpoint
-- The table has column privileges (the encrypted password column is left out), so the new columns are granted one by one.
GRANT SELECT (unidade_id, setor_id) ON ficha_ativos TO glpi_app;--> statement-breakpoint
GRANT INSERT (unidade_id, setor_id) ON ficha_ativos TO glpi_app;--> statement-breakpoint
GRANT UPDATE (unidade_id, setor_id) ON ficha_ativos TO glpi_app;
