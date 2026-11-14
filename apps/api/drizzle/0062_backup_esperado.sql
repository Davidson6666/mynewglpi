-- ==========================================================================================
-- The backup the team expects of a machine (David, 2026-11-14; docs/superpowers/specs/2026-11-14-status-de-backup-design.md): one choice per
-- customer (the default) and at most one per machine (it wins). The state of each machine is worked out by the server from the latest
-- inventory; this table holds only WHAT is expected. Written only through backup_esperado_definir (who may edit machines, inside the
-- portfolio); the machine always belongs to the same customer by a composite key.
-- ==========================================================================================
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'backup_esperado_alterado';--> statement-breakpoint

CREATE TABLE "backup_esperado" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "cliente_id" uuid NOT NULL,
  -- null = the default of the whole customer.
  "maquina_id" uuid,
  "programa" text NOT NULL,
  "dias_maximos" smallint NOT NULL DEFAULT 3,
  "atualizado_por_id" uuid,
  "atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "backup_esperado_cliente_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id"),
  CONSTRAINT "backup_esperado_maquina_fk" FOREIGN KEY ("maquina_id", "cliente_id") REFERENCES "public"."maquinas"("id", "cliente_id"),
  CONSTRAINT "backup_esperado_usuario_fk" FOREIGN KEY ("atualizado_por_id") REFERENCES "public"."usuarios"("id"),
  CONSTRAINT "backup_esperado_programa" CHECK ("programa" IN ('windows', 'veeam', 'acronis', 'macrium', 'iperius', 'easeus', 'backblaze', 'duplicati', 'nenhum')),
  CONSTRAINT "backup_esperado_dias" CHECK ("dias_maximos" BETWEEN 1 AND 30)
);--> statement-breakpoint
CREATE UNIQUE INDEX "backup_esperado_do_cliente" ON "backup_esperado" USING btree ("cliente_id") WHERE "maquina_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "backup_esperado_da_maquina" ON "backup_esperado" USING btree ("maquina_id") WHERE "maquina_id" IS NOT NULL;--> statement-breakpoint

ALTER TABLE backup_esperado ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY backup_esperado_ler ON backup_esperado FOR SELECT
  USING (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
GRANT SELECT ON backup_esperado TO glpi_app;--> statement-breakpoint

-- Choose (or, with a null program, take back) what a customer or a machine must have.
CREATE FUNCTION backup_esperado_definir(p_cliente uuid, p_maquina uuid, p_programa text, p_dias integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_linhas integer;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('editar_maquinas')
     OR p_cliente IS NULL OR p_cliente NOT IN (SELECT app_clientes_visiveis()) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_maquina IS NOT NULL AND NOT EXISTS (SELECT 1 FROM maquinas WHERE id = p_maquina AND cliente_id = p_cliente) THEN
    RAISE EXCEPTION 'nao_encontrado';
  END IF;
  IF p_programa IS NOT NULL AND p_programa NOT IN ('windows', 'veeam', 'acronis', 'macrium', 'iperius', 'easeus', 'backblaze', 'duplicati', 'nenhum') THEN
    RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
  END IF;
  IF p_dias IS NULL OR p_dias NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
  END IF;
  IF p_programa IS NULL THEN
    DELETE FROM backup_esperado WHERE cliente_id = p_cliente AND maquina_id IS NOT DISTINCT FROM p_maquina;
    GET DIAGNOSTICS v_linhas = ROW_COUNT;
    IF v_linhas = 0 THEN RETURN; END IF;
  ELSIF p_maquina IS NULL THEN
    INSERT INTO backup_esperado (cliente_id, maquina_id, programa, dias_maximos, atualizado_por_id)
    VALUES (p_cliente, NULL, p_programa, p_dias, app_usuario_id())
    ON CONFLICT (cliente_id) WHERE maquina_id IS NULL
    DO UPDATE SET programa = EXCLUDED.programa, dias_maximos = EXCLUDED.dias_maximos, atualizado_por_id = EXCLUDED.atualizado_por_id, atualizado_em = now();
  ELSE
    INSERT INTO backup_esperado (cliente_id, maquina_id, programa, dias_maximos, atualizado_por_id)
    VALUES (p_cliente, p_maquina, p_programa, p_dias, app_usuario_id())
    ON CONFLICT (maquina_id) WHERE maquina_id IS NOT NULL
    DO UPDATE SET programa = EXCLUDED.programa, dias_maximos = EXCLUDED.dias_maximos, atualizado_por_id = EXCLUDED.atualizado_por_id, atualizado_em = now();
  END IF;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'backup_esperado_alterado', CASE WHEN p_maquina IS NULL THEN 'clientes' ELSE 'maquinas' END,
          coalesce(p_maquina, p_cliente), p_cliente);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION backup_esperado_definir(uuid, uuid, text, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION backup_esperado_definir(uuid, uuid, text, integer) TO glpi_app;
