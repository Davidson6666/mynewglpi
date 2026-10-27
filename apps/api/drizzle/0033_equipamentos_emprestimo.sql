CREATE TABLE "equipamentos_emprestimo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"chamado_id" uuid NOT NULL,
	"maquina_id" uuid,
	"descricao" text NOT NULL,
	"identificacao" text,
	"entregue_por" text NOT NULL,
	"recebido_por_id" uuid NOT NULL,
	"entrada_em" timestamp with time zone DEFAULT now() NOT NULL,
	"saida_em" timestamp with time zone,
	"devolvido_a" text,
	"devolvido_por_id" uuid,
	"motivo_da_saida" text,
	CONSTRAINT "equipamentos_descricao" CHECK (char_length("equipamentos_emprestimo"."descricao") between 3 and 200),
	CONSTRAINT "equipamentos_saida_completa" CHECK (("equipamentos_emprestimo"."saida_em" is null and "equipamentos_emprestimo"."devolvido_a" is null and "equipamentos_emprestimo"."devolvido_por_id" is null and "equipamentos_emprestimo"."motivo_da_saida" is null)
        or ("equipamentos_emprestimo"."saida_em" is not null and "equipamentos_emprestimo"."devolvido_a" is not null and "equipamentos_emprestimo"."devolvido_por_id" is not null and "equipamentos_emprestimo"."motivo_da_saida" is not null and "equipamentos_emprestimo"."saida_em" >= "equipamentos_emprestimo"."entrada_em"))
);
--> statement-breakpoint
ALTER TABLE "equipamentos_emprestimo" ADD CONSTRAINT "equipamentos_emprestimo_recebido_por_id_usuarios_id_fk" FOREIGN KEY ("recebido_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipamentos_emprestimo" ADD CONSTRAINT "equipamentos_emprestimo_devolvido_por_id_usuarios_id_fk" FOREIGN KEY ("devolvido_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipamentos_emprestimo" ADD CONSTRAINT "equipamentos_chamado_fk" FOREIGN KEY ("chamado_id","cliente_id") REFERENCES "public"."chamados"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipamentos_emprestimo" ADD CONSTRAINT "equipamentos_maquina_fk" FOREIGN KEY ("maquina_id","cliente_id") REFERENCES "public"."maquinas"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "equipamentos_chamado_idx" ON "equipamentos_emprestimo" USING btree ("chamado_id");--> statement-breakpoint
CREATE INDEX "equipamentos_na_loja_idx" ON "equipamentos_emprestimo" USING btree ("cliente_id") WHERE "equipamentos_emprestimo"."saida_em" is null;
--> statement-breakpoint
-- ==========================================================================================
-- Stage 6 (docs/etapa-6.md, "Entrada e saída de equipamento"; D8).
--  - Only the team, and only the customers it sees. A customer user has no policy at all: nothing here reaches them.
--  - The entry is an INSERT (saida_em must be empty; the ticket must not be closed). The exit is the single closing UPDATE of that very
--    row, once: nothing else may change, the time of the exit is the database's own clock, and nothing is ever deleted.
--  - "Saída sem entrada" cannot exist: there is no row to close.
-- ==========================================================================================

CREATE FUNCTION equipamentos_validar() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_status status_chamado;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.saida_em IS NOT NULL THEN
      RAISE EXCEPTION 'equipamento_saida_sem_entrada' USING ERRCODE = '23514';
    END IF;
    SELECT status INTO v_status FROM chamados WHERE id = NEW.chamado_id AND cliente_id = NEW.cliente_id;
    IF v_status IS NULL OR v_status = 'fechado' THEN
      RAISE EXCEPTION 'equipamento_chamado_fechado' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  -- UPDATE: only the closing, once, and nothing else changes.
  IF OLD.saida_em IS NOT NULL THEN
    RAISE EXCEPTION 'equipamento_ja_devolvido' USING ERRCODE = '23514';
  END IF;
  IF NEW.saida_em IS NULL THEN
    RAISE EXCEPTION 'equipamento_imutavel' USING ERRCODE = '42501';
  END IF;
  IF (NEW.id, NEW.cliente_id, NEW.chamado_id, NEW.maquina_id, NEW.descricao, NEW.identificacao, NEW.entregue_por,
      NEW.recebido_por_id, NEW.entrada_em)
     IS DISTINCT FROM
     (OLD.id, OLD.cliente_id, OLD.chamado_id, OLD.maquina_id, OLD.descricao, OLD.identificacao, OLD.entregue_por,
      OLD.recebido_por_id, OLD.entrada_em) THEN
    RAISE EXCEPTION 'equipamento_imutavel' USING ERRCODE = '42501';
  END IF;
  NEW.saida_em := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint

CREATE TRIGGER equipamentos_validar BEFORE INSERT OR UPDATE ON equipamentos_emprestimo
  FOR EACH ROW EXECUTE FUNCTION equipamentos_validar();
--> statement-breakpoint

CREATE FUNCTION equipamentos_sem_apagar() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'equipamento_imutavel' USING ERRCODE = '42501';
END
$$;
--> statement-breakpoint

CREATE TRIGGER equipamentos_sem_apagar BEFORE DELETE ON equipamentos_emprestimo
  FOR EACH ROW EXECUTE FUNCTION equipamentos_sem_apagar();
--> statement-breakpoint

ALTER TABLE equipamentos_emprestimo ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY equipamentos_ler ON equipamentos_emprestimo FOR SELECT
  USING (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));
--> statement-breakpoint
CREATE POLICY equipamentos_entrada ON equipamentos_emprestimo FOR INSERT
  WITH CHECK (
    app_eh_equipe() AND app_tem_permissao('atender_chamados')
    AND cliente_id IN (SELECT app_clientes_visiveis())
    AND recebido_por_id = app_usuario_id()
  );
--> statement-breakpoint
CREATE POLICY equipamentos_saida ON equipamentos_emprestimo FOR UPDATE
  USING (
    app_eh_equipe() AND app_tem_permissao('atender_chamados')
    AND cliente_id IN (SELECT app_clientes_visiveis())
  )
  WITH CHECK (devolvido_por_id = app_usuario_id());
--> statement-breakpoint

GRANT SELECT, INSERT ON equipamentos_emprestimo TO glpi_app;
--> statement-breakpoint
GRANT UPDATE (saida_em, devolvido_a, devolvido_por_id, motivo_da_saida) ON equipamentos_emprestimo TO glpi_app;
