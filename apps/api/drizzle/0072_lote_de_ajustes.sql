-- ==========================================================================================
-- Batch of Windows tweaks and packages (docs/superpowers/specs/2026-12-04-lote-de-ajustes-design.md; plan 2026-12-04-lote-de-ajustes.md).
-- A package is a named, ordered list of tweaks of the catalog. A batch launches a list of tweaks on up to 100 machines of ONE customer;
-- the server keeps the queue and runs one action per machine at a time (parts 2 and 3 of this file).
--   * Every table here is changed ONLY by the functions below (the application role can read, never write); every change is audited.
--   * Permission to change: aplicar_ajustes (admin and manager). To read: ver_maquinas, and only customers of the user's portfolio.
-- No permission is created or changed. No history table changes.
-- ==========================================================================================
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'lote_ajustes_lancado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'lote_ajustes_cancelado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'pacote_ajustes_salvo';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'pacote_ajustes_apagado';--> statement-breakpoint

CREATE TABLE "pacotes_de_ajustes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  -- null = a general package, useful to every customer.
  "cliente_id" uuid,
  "nome" text NOT NULL,
  "criado_por_id" uuid NOT NULL,
  "criado_em" timestamp with time zone DEFAULT now() NOT NULL,
  "alterado_em" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "pacotes_de_ajustes_cliente_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id"),
  CONSTRAINT "pacotes_de_ajustes_usuario_fk" FOREIGN KEY ("criado_por_id") REFERENCES "public"."usuarios"("id"),
  CONSTRAINT "pacotes_de_ajustes_nome" CHECK (char_length("nome") BETWEEN 1 AND 80 AND "nome" = btrim("nome"))
);--> statement-breakpoint
CREATE INDEX "pacotes_de_ajustes_cliente_idx" ON "pacotes_de_ajustes" USING btree ("cliente_id");--> statement-breakpoint

CREATE TABLE "pacote_ajustes_itens" (
  "pacote_id" uuid NOT NULL,
  "ajuste_id" text NOT NULL,
  "posicao" integer NOT NULL,
  CONSTRAINT "pacote_ajustes_itens_pkey" PRIMARY KEY ("pacote_id", "ajuste_id"),
  CONSTRAINT "pacote_ajustes_itens_posicao_unica" UNIQUE ("pacote_id", "posicao"),
  CONSTRAINT "pacote_ajustes_itens_pacote_fk" FOREIGN KEY ("pacote_id") REFERENCES "public"."pacotes_de_ajustes"("id") ON DELETE CASCADE,
  CONSTRAINT "pacote_ajustes_itens_ajuste_fk" FOREIGN KEY ("ajuste_id") REFERENCES "public"."ajustes_catalogo"("id"),
  CONSTRAINT "pacote_ajustes_itens_posicao" CHECK ("posicao" BETWEEN 1 AND 30)
);--> statement-breakpoint

ALTER TABLE pacotes_de_ajustes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE pacote_ajustes_itens ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY pacotes_de_ajustes_ler ON pacotes_de_ajustes FOR SELECT
  USING (app_eh_equipe() AND app_tem_permissao('ver_maquinas')
         AND (cliente_id IS NULL OR cliente_id IN (SELECT app_clientes_visiveis())));--> statement-breakpoint
CREATE POLICY pacote_ajustes_itens_ler ON pacote_ajustes_itens FOR SELECT
  USING (EXISTS (SELECT 1 FROM pacotes_de_ajustes p WHERE p.id = pacote_id));--> statement-breakpoint
GRANT SELECT ON pacotes_de_ajustes, pacote_ajustes_itens TO glpi_app;--> statement-breakpoint

-- ---------- Save (create when p_id is null; editing replaces the whole list) ----------
CREATE FUNCTION pacote_ajustes_salvar(p_id uuid, p_cliente uuid, p_nome text, p_ajustes jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_nome text := btrim(coalesce(p_nome, ''));
  v_id uuid := p_id;
  v_total integer;
  v_distintos integer;
  v_validos integer;
BEGIN
  IF NOT (app_eh_equipe() AND app_tem_permissao('aplicar_ajustes')) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_cliente IS NOT NULL AND p_cliente NOT IN (SELECT app_clientes_visiveis()) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_nome) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'pacote_invalido' USING ERRCODE = '22023';
  END IF;
  IF p_ajustes IS NULL OR jsonb_typeof(p_ajustes) <> 'array' THEN
    RAISE EXCEPTION 'pacote_invalido' USING ERRCODE = '22023';
  END IF;
  v_total := jsonb_array_length(p_ajustes);
  IF v_total NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'pacote_invalido' USING ERRCODE = '22023';
  END IF;
  SELECT count(DISTINCT x), count(*) FILTER (WHERE EXISTS (SELECT 1 FROM ajustes_catalogo c WHERE c.id = x))
    INTO v_distintos, v_validos
  FROM jsonb_array_elements_text(p_ajustes) AS x;
  IF v_distintos <> v_total THEN
    RAISE EXCEPTION 'pacote_invalido' USING ERRCODE = '22023';
  END IF;
  IF v_validos <> v_total THEN
    RAISE EXCEPTION 'ajuste_fora_do_catalogo' USING ERRCODE = '22023';
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO pacotes_de_ajustes (cliente_id, nome, criado_por_id) VALUES (p_cliente, v_nome, app_usuario_id()) RETURNING id INTO v_id;
  ELSE
    -- The row is visible only if it is general or of a customer the user sees (RLS of the owner is bypassed here, so check it by hand).
    PERFORM 1 FROM pacotes_de_ajustes WHERE id = v_id AND (cliente_id IS NULL OR cliente_id IN (SELECT app_clientes_visiveis())) FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'pacote_inexistente' USING ERRCODE = '22023';
    END IF;
    UPDATE pacotes_de_ajustes SET cliente_id = p_cliente, nome = v_nome, alterado_em = now() WHERE id = v_id;
    DELETE FROM pacote_ajustes_itens WHERE pacote_id = v_id;
  END IF;
  INSERT INTO pacote_ajustes_itens (pacote_id, ajuste_id, posicao)
  SELECT v_id, x, o FROM jsonb_array_elements_text(p_ajustes) WITH ORDINALITY AS t(x, o);
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, detalhes)
  VALUES (app_usuario_id(), 'pacote_ajustes_salvo', 'pacotes_de_ajustes', v_id, p_cliente,
    jsonb_build_object('recurso', v_nome || ' (' || v_total || ' ajustes)'));
  RETURN v_id;
END
$$;--> statement-breakpoint

CREATE FUNCTION pacote_ajustes_apagar(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  p pacotes_de_ajustes;
BEGIN
  IF NOT (app_eh_equipe() AND app_tem_permissao('aplicar_ajustes')) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO p FROM pacotes_de_ajustes
  WHERE id = p_id AND (cliente_id IS NULL OR cliente_id IN (SELECT app_clientes_visiveis())) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'pacote_inexistente' USING ERRCODE = '22023';
  END IF;
  DELETE FROM pacotes_de_ajustes WHERE id = p.id;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, detalhes)
  VALUES (app_usuario_id(), 'pacote_ajustes_apagado', 'pacotes_de_ajustes', p.id, p.cliente_id, jsonb_build_object('recurso', p.nome));
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION pacote_ajustes_salvar(uuid, uuid, text, jsonb), pacote_ajustes_apagar(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pacote_ajustes_salvar(uuid, uuid, text, jsonb), pacote_ajustes_apagar(uuid) TO glpi_app;
