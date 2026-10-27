CREATE TABLE "maquina_pessoas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"maquina_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"setor" text,
	"usuario_id" uuid,
	"informado_por" text NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"ligado_por_id" uuid,
	"ligado_em" timestamp with time zone,
	CONSTRAINT "maquina_pessoas_nome" CHECK (char_length(btrim("maquina_pessoas"."nome")) between 2 and 80),
	CONSTRAINT "maquina_pessoas_setor" CHECK ("maquina_pessoas"."setor" is null or char_length(btrim("maquina_pessoas"."setor")) between 1 and 60),
	CONSTRAINT "maquina_pessoas_origem" CHECK ("maquina_pessoas"."informado_por" in ('instalador', 'equipe')),
	CONSTRAINT "maquina_pessoas_ligacao" CHECK (("maquina_pessoas"."usuario_id" is null) = ("maquina_pessoas"."ligado_em" is null))
);
--> statement-breakpoint
ALTER TABLE "maquina_pessoas" ADD CONSTRAINT "maquina_pessoas_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maquina_pessoas" ADD CONSTRAINT "maquina_pessoas_ligado_por_id_usuarios_id_fk" FOREIGN KEY ("ligado_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maquina_pessoas" ADD CONSTRAINT "maquina_pessoas_maquina_fk" FOREIGN KEY ("maquina_id","cliente_id") REFERENCES "public"."maquinas"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "maquina_pessoas_conta_unica" ON "maquina_pessoas" USING btree ("maquina_id","usuario_id") WHERE "maquina_pessoas"."usuario_id" is not null;--> statement-breakpoint
CREATE INDEX "maquina_pessoas_maquina_idx" ON "maquina_pessoas" USING btree ("maquina_id");--> statement-breakpoint
CREATE INDEX "maquina_pessoas_usuario_idx" ON "maquina_pessoas" USING btree ("usuario_id");
-- ==========================================================================================
-- Stage 5, step 9, parts 2 and 3 (docs/etapa-5.md, "Passo 9"): who uses each computer.
--  - The installer (agent) may send up to 5 names while the machine WAITS for approval; the team may add, link and remove names later.
--  - A name may be linked to a portal account of THE SAME customer (trigger). At most 10 names per machine.
--  - Team: reads and writes the names of the customers it sees (writing needs "cadastrar_maquinas").
--  - Customer user: reads ONLY the rows linked to their own account, of machines they may see. They never read the other names.
--  - Not a history table: the team may fix and remove a name.
-- ==========================================================================================

ALTER TABLE maquina_pessoas ENABLE ROW LEVEL SECURITY;

CREATE POLICY maquina_pessoas_ler ON maquina_pessoas FOR SELECT
  USING (
    (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()))
    OR (
      app_usuario_tipo() = 'cliente'
      AND usuario_id = app_usuario_id()
      AND maquina_id IN (SELECT id FROM maquinas)
    )
  );
CREATE POLICY maquina_pessoas_criar ON maquina_pessoas FOR INSERT
  WITH CHECK (
    app_eh_equipe() AND app_tem_permissao('cadastrar_maquinas')
    AND cliente_id IN (SELECT app_clientes_visiveis())
    AND informado_por = 'equipe'
  );
CREATE POLICY maquina_pessoas_alterar ON maquina_pessoas FOR UPDATE
  USING (app_eh_equipe() AND app_tem_permissao('cadastrar_maquinas') AND cliente_id IN (SELECT app_clientes_visiveis()))
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('cadastrar_maquinas') AND cliente_id IN (SELECT app_clientes_visiveis()));
CREATE POLICY maquina_pessoas_apagar ON maquina_pessoas FOR DELETE
  USING (app_eh_equipe() AND app_tem_permissao('cadastrar_maquinas') AND cliente_id IN (SELECT app_clientes_visiveis()));

GRANT SELECT, INSERT, DELETE ON maquina_pessoas TO glpi_app;
GRANT UPDATE (nome, setor, usuario_id, ligado_por_id, ligado_em) ON maquina_pessoas TO glpi_app;

-- ---------- A name is linked only to a customer account of the same customer; at most 10 names per machine ----------
CREATE FUNCTION maquina_pessoas_validar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.usuario_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM usuario_cliente uc JOIN usuarios u ON u.id = uc.usuario_id
    WHERE uc.usuario_id = NEW.usuario_id AND uc.cliente_id = NEW.cliente_id AND u.tipo = 'cliente' AND u.ativo
  ) THEN
    RAISE EXCEPTION 'pessoa_conta_invalida' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' AND (SELECT count(*) FROM maquina_pessoas WHERE maquina_id = NEW.maquina_id) >= 10 THEN
    RAISE EXCEPTION 'pessoas_limite' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER maquina_pessoas_validar BEFORE INSERT OR UPDATE ON maquina_pessoas
  FOR EACH ROW EXECUTE FUNCTION maquina_pessoas_validar();

-- ---------- The installer tells who uses the computer (only while the machine waits for approval) ----------
-- Replaces the names the installer sent before and nobody linked yet. NULL = unknown, revoked or cloned agent (the API answers 401).
CREATE FUNCTION agente_informar_pessoas(p_token_hash text, p_impressao text, p_pessoas jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
  m maquinas;
  v jsonb;
  v_nome text;
  v_setor text;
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
    IF char_length(v_nome) NOT BETWEEN 2 AND 80 OR (v_setor IS NOT NULL AND char_length(v_setor) > 60) THEN
      RAISE EXCEPTION 'pessoas_invalidas' USING ERRCODE = '22023';
    END IF;
    INSERT INTO maquina_pessoas (cliente_id, maquina_id, nome, setor, informado_por)
    VALUES (m.cliente_id, m.id, v_nome, v_setor, 'instalador');
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;

REVOKE ALL ON FUNCTION agente_informar_pessoas(text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION agente_informar_pessoas(text, text, jsonb) TO glpi_app;
