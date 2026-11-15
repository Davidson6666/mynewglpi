-- ==========================================================================================
-- The machine report (David, 2026-11-14/15; docs/superpowers/specs/2026-11-14-relatorio-da-maquina-design.md):
--  (1) the table of reference prices of parts and of new machines, filled by hand now and, later, by the weekly price routine; it holds no
--      customer data (a price of a part is the same for everybody), so it has no customer key: the team reads it, and it is written only by
--      a function that checks the permission and the values;
--  (2) the memory kind (DDR3, DDR4, DDR5) that a technician types for ONE machine when the Windows does not say it.
-- ==========================================================================================
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'preco_de_referencia_alterado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'memoria_da_maquina_alterada';--> statement-breakpoint

CREATE TABLE "precos_de_referencia" (
  "chave" text PRIMARY KEY NOT NULL,
  "minimo_centavos" integer NOT NULL,
  "mediano_centavos" integer NOT NULL,
  "maximo_centavos" integer NOT NULL,
  "lojas" smallint NOT NULL DEFAULT 0,
  -- Who put it: "manual" (a person) or the name of the routine ("mercadolivre"...).
  "fonte" text NOT NULL DEFAULT 'manual',
  "atualizado_por_id" uuid,
  "atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "precos_de_referencia_usuario_fk" FOREIGN KEY ("atualizado_por_id") REFERENCES "public"."usuarios"("id"),
  CONSTRAINT "precos_de_referencia_chave" CHECK ("chave" ~ '^[a-z0-9_]{3,60}$'),
  CONSTRAINT "precos_de_referencia_fonte" CHECK ("fonte" ~ '^[a-z_]{1,30}$'),
  CONSTRAINT "precos_de_referencia_valores" CHECK (
    "minimo_centavos" >= 0 AND "minimo_centavos" <= "mediano_centavos" AND "mediano_centavos" <= "maximo_centavos"
    AND "maximo_centavos" <= 100000000
  ),
  CONSTRAINT "precos_de_referencia_lojas" CHECK ("lojas" BETWEEN 0 AND 999)
);--> statement-breakpoint
ALTER TABLE precos_de_referencia ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY precos_de_referencia_ler ON precos_de_referencia FOR SELECT USING (app_eh_equipe());--> statement-breakpoint
GRANT SELECT ON precos_de_referencia TO glpi_app;--> statement-breakpoint

CREATE FUNCTION preco_de_referencia_definir(p_chave text, p_minimo integer, p_mediano integer, p_maximo integer, p_lojas integer)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('fazer_orcamentos') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_chave IS NULL OR p_chave !~ '^[a-z0-9_]{3,60}$'
     OR p_minimo IS NULL OR p_mediano IS NULL OR p_maximo IS NULL OR p_lojas IS NULL
     OR p_minimo < 0 OR p_minimo > p_mediano OR p_mediano > p_maximo OR p_maximo > 100000000
     OR p_lojas NOT BETWEEN 0 AND 999 THEN
    RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
  END IF;
  INSERT INTO precos_de_referencia (chave, minimo_centavos, mediano_centavos, maximo_centavos, lojas, fonte, atualizado_por_id)
  VALUES (p_chave, p_minimo, p_mediano, p_maximo, p_lojas, 'manual', app_usuario_id())
  ON CONFLICT (chave) DO UPDATE SET minimo_centavos = EXCLUDED.minimo_centavos, mediano_centavos = EXCLUDED.mediano_centavos,
    maximo_centavos = EXCLUDED.maximo_centavos, lojas = EXCLUDED.lojas, fonte = 'manual',
    atualizado_por_id = EXCLUDED.atualizado_por_id, atualizado_em = now();
  INSERT INTO auditoria (usuario_id, acao, entidade) VALUES (app_usuario_id(), 'preco_de_referencia_alterado', 'precos_de_referencia');
END
$$;--> statement-breakpoint

CREATE FUNCTION preco_de_referencia_apagar(p_chave text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('fazer_orcamentos') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  DELETE FROM precos_de_referencia WHERE chave = p_chave;
  INSERT INTO auditoria (usuario_id, acao, entidade) VALUES (app_usuario_id(), 'preco_de_referencia_alterado', 'precos_de_referencia');
END
$$;--> statement-breakpoint

CREATE TABLE "maquina_memoria_manual" (
  "maquina_id" uuid PRIMARY KEY NOT NULL,
  "cliente_id" uuid NOT NULL,
  "tipo" text NOT NULL,
  "atualizado_por_id" uuid,
  "atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "maquina_memoria_manual_maquina_fk" FOREIGN KEY ("maquina_id", "cliente_id") REFERENCES "public"."maquinas"("id", "cliente_id"),
  CONSTRAINT "maquina_memoria_manual_usuario_fk" FOREIGN KEY ("atualizado_por_id") REFERENCES "public"."usuarios"("id"),
  CONSTRAINT "maquina_memoria_manual_tipo" CHECK ("tipo" IN ('DDR3', 'DDR4', 'DDR5'))
);--> statement-breakpoint
ALTER TABLE maquina_memoria_manual ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY maquina_memoria_manual_ler ON maquina_memoria_manual FOR SELECT
  USING (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
GRANT SELECT ON maquina_memoria_manual TO glpi_app;--> statement-breakpoint

-- Type the memory kind of ONE machine (null takes it back). Who edits machines, inside the portfolio.
CREATE FUNCTION maquina_memoria_definir(p_maquina uuid, p_tipo text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  m maquinas;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('editar_maquinas') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM maquinas WHERE id = p_maquina AND cliente_id IN (SELECT app_clientes_visiveis());
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_tipo IS NOT NULL AND p_tipo NOT IN ('DDR3', 'DDR4', 'DDR5') THEN
    RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
  END IF;
  IF p_tipo IS NULL THEN
    DELETE FROM maquina_memoria_manual WHERE maquina_id = m.id;
  ELSE
    INSERT INTO maquina_memoria_manual (maquina_id, cliente_id, tipo, atualizado_por_id)
    VALUES (m.id, m.cliente_id, p_tipo, app_usuario_id())
    ON CONFLICT (maquina_id) DO UPDATE SET tipo = EXCLUDED.tipo, atualizado_por_id = EXCLUDED.atualizado_por_id, atualizado_em = now();
  END IF;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'memoria_da_maquina_alterada', 'maquinas', m.id, m.cliente_id);
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION preco_de_referencia_definir(text, integer, integer, integer, integer), preco_de_referencia_apagar(text),
  maquina_memoria_definir(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION preco_de_referencia_definir(text, integer, integer, integer, integer), preco_de_referencia_apagar(text),
  maquina_memoria_definir(uuid, text) TO glpi_app;
