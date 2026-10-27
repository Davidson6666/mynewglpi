ALTER TABLE "maquina_pessoas" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "maquina_pessoas" ADD CONSTRAINT "maquina_pessoas_email" CHECK ("maquina_pessoas"."email" is null or (char_length("maquina_pessoas"."email") <= 120 and "maquina_pessoas"."email" = lower(btrim("maquina_pessoas"."email")) and "maquina_pessoas"."email" ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'));
--> statement-breakpoint
-- Stage 5, step 9 (docs/etapa-5.md, "Passo 9"): the installer may also tell an OPTIONAL e-mail for each name. It only prefills "Criar acesso ao portal"
-- on the machine record; nothing is sent to it and it proves nothing. The team may fix it (same rule as the name).
GRANT UPDATE (email) ON maquina_pessoas TO glpi_app;
--> statement-breakpoint
-- Same function as 0030, one more optional field: "email" (lower case, a plain address, at most 120 letters; anything else refuses the whole list).
CREATE OR REPLACE FUNCTION agente_informar_pessoas(p_token_hash text, p_impressao text, p_pessoas jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
  m maquinas;
  v jsonb;
  v_nome text;
  v_setor text;
  v_email text;
  v_n integer := 0;
BEGIN
  IF a.id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO m FROM maquinas WHERE id = a.maquina_id;
  IF NOT m.pendente_aprovacao THEN
    RAISE EXCEPTION 'maquina_ja_aprovada' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_pessoas) IS DISTINCT FROM 'array' OR jsonb_array_length(p_pessoas) > 5 THEN
    RAISE EXCEPTION 'pessoas_invalidas' USING ERRCODE = '22023';
  END IF;
  DELETE FROM maquina_pessoas WHERE maquina_id = m.id AND informado_por = 'instalador' AND usuario_id IS NULL;
  FOR v IN SELECT * FROM jsonb_array_elements(p_pessoas) LOOP
    IF jsonb_typeof(v) IS DISTINCT FROM 'object' OR jsonb_typeof(v->'nome') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'pessoas_invalidas' USING ERRCODE = '22023';
    END IF;
    v_nome := btrim(regexp_replace(v->>'nome', '[[:cntrl:]]', '', 'g'));
    v_setor := nullif(btrim(regexp_replace(coalesce(v->>'setor', ''), '[[:cntrl:]]', '', 'g')), '');
    v_email := nullif(lower(btrim(regexp_replace(coalesce(v->>'email', ''), '[[:cntrl:]]', '', 'g'))), '');
    IF char_length(v_nome) NOT BETWEEN 2 AND 80 OR (v_setor IS NOT NULL AND char_length(v_setor) > 60) THEN
      RAISE EXCEPTION 'pessoas_invalidas' USING ERRCODE = '22023';
    END IF;
    IF v_email IS NOT NULL AND (char_length(v_email) > 120 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$') THEN
      RAISE EXCEPTION 'pessoas_invalidas' USING ERRCODE = '22023';
    END IF;
    INSERT INTO maquina_pessoas (cliente_id, maquina_id, nome, setor, email, informado_por)
    VALUES (m.cliente_id, m.id, v_nome, v_setor, v_email, 'instalador');
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;
