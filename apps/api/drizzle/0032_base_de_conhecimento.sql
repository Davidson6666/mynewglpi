CREATE TYPE "public"."visibilidade_artigo" AS ENUM('interno', 'publico');--> statement-breakpoint
CREATE TABLE "artigo_versoes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"artigo_id" uuid NOT NULL,
	"versao" integer NOT NULL,
	"titulo" text NOT NULL,
	"corpo" text NOT NULL,
	"autor_id" uuid,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artigo_versoes_unica" UNIQUE("artigo_id","versao")
);
--> statement-breakpoint
CREATE TABLE "artigos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"titulo" text NOT NULL,
	"corpo" text DEFAULT '' NOT NULL,
	"categoria_id" uuid,
	"cliente_id" uuid,
	"modelo_equipamento" text,
	"visibilidade" "visibilidade_artigo" DEFAULT 'interno' NOT NULL,
	"responsavel_id" uuid NOT NULL,
	"chamado_origem_id" uuid,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"revisado_em" timestamp with time zone,
	"revisado_por_id" uuid,
	"publicado_em" timestamp with time zone,
	"arquivado" boolean DEFAULT false NOT NULL,
	CONSTRAINT "artigos_titulo" CHECK (char_length("artigos"."titulo") between 3 and 120),
	CONSTRAINT "artigos_corpo" CHECK (char_length("artigos"."corpo") <= 20000),
	CONSTRAINT "artigos_publico_generico_e_revisado" CHECK ("artigos"."visibilidade" <> 'publico' or ("artigos"."cliente_id" is null and "artigos"."revisado_em" is not null and "artigos"."revisado_por_id" is not null and "artigos"."publicado_em" is not null))
);
--> statement-breakpoint
ALTER TABLE "artigo_versoes" ADD CONSTRAINT "artigo_versoes_artigo_id_artigos_id_fk" FOREIGN KEY ("artigo_id") REFERENCES "public"."artigos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artigo_versoes" ADD CONSTRAINT "artigo_versoes_autor_id_usuarios_id_fk" FOREIGN KEY ("autor_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artigos" ADD CONSTRAINT "artigos_categoria_id_categorias_id_fk" FOREIGN KEY ("categoria_id") REFERENCES "public"."categorias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artigos" ADD CONSTRAINT "artigos_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artigos" ADD CONSTRAINT "artigos_responsavel_id_usuarios_id_fk" FOREIGN KEY ("responsavel_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artigos" ADD CONSTRAINT "artigos_chamado_origem_id_chamados_id_fk" FOREIGN KEY ("chamado_origem_id") REFERENCES "public"."chamados"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artigos" ADD CONSTRAINT "artigos_revisado_por_id_usuarios_id_fk" FOREIGN KEY ("revisado_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "artigo_versoes_artigo_idx" ON "artigo_versoes" USING btree ("artigo_id");--> statement-breakpoint
CREATE INDEX "artigos_visibilidade_idx" ON "artigos" USING btree ("visibilidade");--> statement-breakpoint
CREATE INDEX "artigos_cliente_idx" ON "artigos" USING btree ("cliente_id");--> statement-breakpoint
CREATE INDEX "artigos_chamado_origem_idx" ON "artigos" USING btree ("chamado_origem_id");

--> statement-breakpoint
-- ==========================================================================================
-- Stage 6 (docs/etapa-6.md, "Base de conhecimento"; D5).
--  - Team: reads the generic articles and those of the customers it sees; writes with "atender_chamados". Nothing is deleted (archive).
--  - Customer user: reads ONLY articles that are public and not archived. An internal article never reaches a customer, not even by id.
--  - A PUBLIC article (trigger below): only by who has "publicar_artigos", generic (no customer), already reviewed, and with NO customer
--    name or code, customer address, network address (IP), AnyDesk id or password in the title or the text. The database says only the KIND
--    of the problem, never the text that matched.
--  - artigo_versoes keeps what the article said before each edit. Written by a trigger; nobody may change or delete a version.
-- ==========================================================================================

-- ---------- What a public article may not hold ----------
CREATE FUNCTION artigo_conteudo_proibido(p_texto text) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_motivos text[] := ARRAY[]::text[];
  v_texto text := coalesce(p_texto, '');
  v_baixo text := lower(coalesce(p_texto, ''));
  v_sem_espacos text := regexp_replace(coalesce(p_texto, ''), '\s', '', 'g');
BEGIN
  IF EXISTS (
    SELECT 1 FROM clientes c
    WHERE (char_length(c.razao_social) >= 4 AND position(lower(c.razao_social) IN v_baixo) > 0)
       OR (c.nome_fantasia IS NOT NULL AND char_length(c.nome_fantasia) >= 4 AND position(lower(c.nome_fantasia) IN v_baixo) > 0)
       OR (char_length(c.codigo_cliente) >= 4 AND position(lower(c.codigo_cliente) IN v_baixo) > 0)
  ) THEN
    v_motivos := array_append(v_motivos, 'nome_de_cliente'::text);
  END IF;
  IF EXISTS (
    SELECT 1 FROM clientes c
    WHERE c.endereco IS NOT NULL AND char_length(c.endereco) >= 8 AND position(lower(c.endereco) IN v_baixo) > 0
  ) OR EXISTS (
    SELECT 1 FROM unidades u
    WHERE u.endereco IS NOT NULL AND char_length(u.endereco) >= 8 AND position(lower(u.endereco) IN v_baixo) > 0
  ) THEN
    v_motivos := array_append(v_motivos, 'endereco_de_cliente'::text);
  END IF;
  -- IPv4 (each part 0 to 255; a build number like 10.0.19045.1234 is not one) and IPv6.
  IF v_texto ~ '(^|[^0-9.])((25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])([^0-9.]|$)'
     OR v_baixo ~ '(^|[^0-9a-f:])([0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}([^0-9a-f:]|$)' THEN
    v_motivos := array_append(v_motivos, 'ip'::text);
  END IF;
  IF v_baixo ~ 'anydesk[^0-9]{0,30}[0-9]{3} ?[0-9]{3} ?[0-9]{3,4}'
     OR EXISTS (
       SELECT 1 FROM maquinas m
       WHERE m.anydesk_id IS NOT NULL
         AND char_length(regexp_replace(m.anydesk_id, '\s', '', 'g')) >= 6
         AND position(regexp_replace(m.anydesk_id, '\s', '', 'g') IN v_sem_espacos) > 0
     ) THEN
    v_motivos := array_append(v_motivos, 'anydesk'::text);
  END IF;
  -- "senha: xxx", "password=xxx", "senha é xxx": a word for password followed by a delimiter and a value.
  IF v_baixo ~ '(senha|password|passwd|pwd|passcode)[ ]*(:|=)[ ]*[^ \n]{3,}'
     OR v_baixo ~ '(senha|password|passwd)[ ]+(é|eh|is)[ ]+[^ \n]{3,}' THEN
    v_motivos := array_append(v_motivos, 'senha'::text);
  END IF;
  RETURN v_motivos;
END
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION artigo_conteudo_proibido(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION artigo_conteudo_proibido(text) TO glpi_app;
--> statement-breakpoint

-- ---------- Rules of the article (who publishes, what a public one may hold) ----------
CREATE FUNCTION artigos_validar() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_motivos text[];
  v_dono boolean := app_eh_dono('artigos');
  v_publica boolean := v_dono OR app_tem_permissao('publicar_artigos');
BEGIN
  IF NEW.visibilidade = 'publico' THEN
    -- Becoming public, or changing a public article: only who may publish.
    IF NOT v_publica AND (
         TG_OP = 'INSERT'
         OR OLD.visibilidade <> 'publico'
         OR (NEW.titulo, NEW.corpo, NEW.cliente_id, NEW.arquivado) IS DISTINCT FROM (OLD.titulo, OLD.corpo, OLD.cliente_id, OLD.arquivado)
       ) THEN
      RAISE EXCEPTION 'artigo_publico_exige_permissao' USING ERRCODE = '42501';
    END IF;
    v_motivos := artigo_conteudo_proibido(NEW.titulo || E'\n' || NEW.corpo);
    IF coalesce(array_length(v_motivos, 1), 0) > 0 THEN
      RAISE EXCEPTION 'artigo_conteudo_proibido: %', array_to_string(v_motivos, ',') USING ERRCODE = '23514';
    END IF;
  ELSIF TG_OP = 'UPDATE' AND OLD.visibilidade = 'publico' AND NOT v_publica THEN
    -- Taking an article off the public list is also for who publishes.
    RAISE EXCEPTION 'artigo_publico_exige_permissao' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.atualizado_em := now();
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint

CREATE TRIGGER artigos_validar BEFORE INSERT OR UPDATE ON artigos
  FOR EACH ROW EXECUTE FUNCTION artigos_validar();
--> statement-breakpoint

-- ---------- The version before each edit ----------
CREATE FUNCTION artigos_guardar_versao() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO artigo_versoes (artigo_id, versao, titulo, corpo, autor_id)
  VALUES (
    OLD.id,
    coalesce((SELECT max(versao) FROM artigo_versoes WHERE artigo_id = OLD.id), 0) + 1,
    OLD.titulo, OLD.corpo, app_usuario_id()
  );
  RETURN NEW;
END
$$;
--> statement-breakpoint

CREATE TRIGGER artigos_guardar_versao AFTER UPDATE ON artigos
  FOR EACH ROW WHEN (OLD.titulo IS DISTINCT FROM NEW.titulo OR OLD.corpo IS DISTINCT FROM NEW.corpo)
  EXECUTE FUNCTION artigos_guardar_versao();
--> statement-breakpoint

-- Nobody changes or removes a version (history): not even the owner of the tables by accident.
CREATE FUNCTION artigo_versoes_imutavel() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'artigo_versao_imutavel' USING ERRCODE = '42501';
END
$$;
--> statement-breakpoint

CREATE TRIGGER artigo_versoes_imutavel BEFORE UPDATE OR DELETE ON artigo_versoes
  FOR EACH ROW EXECUTE FUNCTION artigo_versoes_imutavel();
--> statement-breakpoint

-- ---------- Row level security ----------
ALTER TABLE artigos ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY artigos_ler ON artigos FOR SELECT
  USING (
    (app_eh_equipe() AND (cliente_id IS NULL OR cliente_id IN (SELECT app_clientes_visiveis())))
    OR (app_usuario_tipo() = 'cliente' AND visibilidade = 'publico' AND NOT arquivado)
  );
--> statement-breakpoint
CREATE POLICY artigos_criar ON artigos FOR INSERT
  WITH CHECK (
    app_eh_equipe() AND app_tem_permissao('atender_chamados')
    AND (cliente_id IS NULL OR cliente_id IN (SELECT app_clientes_visiveis()))
    AND responsavel_id = app_usuario_id()
  );
--> statement-breakpoint
CREATE POLICY artigos_alterar ON artigos FOR UPDATE
  USING (
    app_eh_equipe() AND app_tem_permissao('atender_chamados')
    AND (cliente_id IS NULL OR cliente_id IN (SELECT app_clientes_visiveis()))
  )
  WITH CHECK (
    app_eh_equipe() AND app_tem_permissao('atender_chamados')
    AND (cliente_id IS NULL OR cliente_id IN (SELECT app_clientes_visiveis()))
  );
--> statement-breakpoint

ALTER TABLE artigo_versoes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY artigo_versoes_ler ON artigo_versoes FOR SELECT
  USING (app_eh_equipe() AND artigo_id IN (SELECT id FROM artigos));
--> statement-breakpoint

-- No DELETE anywhere; the versions have no INSERT or UPDATE for the application either (the trigger writes them).
GRANT SELECT, INSERT ON artigos TO glpi_app;
--> statement-breakpoint
GRANT UPDATE (titulo, corpo, categoria_id, cliente_id, modelo_equipamento, visibilidade, responsavel_id, atualizado_em,
              revisado_em, revisado_por_id, publicado_em, arquivado) ON artigos TO glpi_app;
--> statement-breakpoint
GRANT SELECT ON artigo_versoes TO glpi_app;
--> statement-breakpoint

CREATE INDEX artigos_busca_idx ON artigos USING gin (to_tsvector('portuguese'::regconfig, titulo || ' ' || corpo));
