-- Stage 2 security layer: RLS for the records tables, machine triggers, audit details
-- and grants. Same model as 0001_seguranca.sql: visibility comes from app.usuario_id only.

-- ---------- Helpers ----------

CREATE FUNCTION app_eh_equipe() RETURNS boolean
LANGUAGE sql STABLE
AS $$ SELECT coalesce(app_usuario_tipo() = 'equipe', false) $$;

-- True when the current role owns the table (migrations, seeds, maintenance). Triggers skip
-- application-level rules for the owner; the API never connects as the owner.
CREATE FUNCTION app_eh_dono(p_tabela text) RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT current_user = (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = p_tabela)
$$;

-- ---------- auditoria.detalhes: two new keys (approved in docs/etapa-2.md) ----------
-- Also enforced here: anydesk_id and observacoes_internas changes never carry values.

CREATE OR REPLACE FUNCTION auditoria_detalhes_validos(d jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE
    WHEN d IS NULL THEN true
    WHEN jsonb_typeof(d) <> 'object' THEN false
    WHEN EXISTS (
      SELECT 1 FROM jsonb_object_keys(d) k
      WHERE k NOT IN (
        'motivo', 'perfis_antes', 'perfis_depois',
        'permissoes_antes', 'permissoes_depois', 'dispositivo_novo',
        'alteracoes', 'importacao'
      )
    ) THEN false
    WHEN d ? 'alteracoes' AND jsonb_typeof(d -> 'alteracoes') <> 'array' THEN false
    WHEN d ? 'alteracoes' AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(d -> 'alteracoes') e
      WHERE e ->> 'campo' IN ('anydesk_id', 'observacoes_internas')
        AND (e ? 'antes' OR e ? 'depois')
    ) THEN false
    ELSE true
  END
$$;

-- ---------- Machine rules (defense in depth for the API checks) ----------

-- editar_maquinas covers only operational fields; cadastrar_maquinas covers everything.
-- status_agente/ultimo_contato_em are read-only for the application until stage 5.
CREATE FUNCTION maquinas_restringir_campos() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF app_eh_dono('maquinas') THEN
    RETURN NEW;
  END IF;
  IF NEW.cliente_id IS DISTINCT FROM OLD.cliente_id THEN
    RAISE EXCEPTION 'maquina_cliente_imutavel' USING ERRCODE = '42501';
  END IF;
  IF (NEW.status_agente, NEW.ultimo_contato_em) IS DISTINCT FROM (OLD.status_agente, OLD.ultimo_contato_em) THEN
    RAISE EXCEPTION 'maquina_campo_somente_leitura' USING ERRCODE = '42501';
  END IF;
  IF NOT app_tem_permissao('cadastrar_maquinas')
     AND (NEW.nome, NEW.patrimonio, NEW.serial, NEW.nota_fiscal, NEW.garantia_ate, NEW.unidade_id, NEW.ativo)
         IS DISTINCT FROM
         (OLD.nome, OLD.patrimonio, OLD.serial, OLD.nota_fiscal, OLD.garantia_ate, OLD.unidade_id, OLD.ativo)
  THEN
    RAISE EXCEPTION 'maquina_campo_de_gestao' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER maquinas_restringir_campos
BEFORE UPDATE ON maquinas
FOR EACH ROW EXECUTE FUNCTION maquinas_restringir_campos();

-- Machine history is written here, so no path (screen, import, API) can skip it.
CREATE FUNCTION maquinas_registrar_eventos() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_autor uuid := app_usuario_id();
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
    VALUES (NEW.id, NEW.cliente_id, v_autor, 'maquina_criada', jsonb_build_object('nome', NEW.nome));
    RETURN NEW;
  END IF;

  IF NEW.usuario_atual IS DISTINCT FROM OLD.usuario_atual THEN
    INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_anteriores, dados_novos)
    VALUES (NEW.id, NEW.cliente_id, v_autor, 'troca_usuario',
      jsonb_build_object('usuario_atual', OLD.usuario_atual),
      jsonb_build_object('usuario_atual', NEW.usuario_atual));
  END IF;
  -- Kept with values on purpose (approved): the team needs to know which ID was valid
  -- when. The table is team-only and these values never go to exports, reports or logs.
  IF NEW.anydesk_id IS DISTINCT FROM OLD.anydesk_id THEN
    INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_anteriores, dados_novos)
    VALUES (NEW.id, NEW.cliente_id, v_autor, 'troca_anydesk',
      jsonb_build_object('anydesk_id', OLD.anydesk_id),
      jsonb_build_object('anydesk_id', NEW.anydesk_id));
  END IF;
  IF NEW.sistema_operacional IS DISTINCT FROM OLD.sistema_operacional THEN
    INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_anteriores, dados_novos)
    VALUES (NEW.id, NEW.cliente_id, v_autor, 'troca_sistema',
      jsonb_build_object('sistema_operacional', OLD.sistema_operacional),
      jsonb_build_object('sistema_operacional', NEW.sistema_operacional));
  END IF;
  IF NEW.ip_interno IS DISTINCT FROM OLD.ip_interno THEN
    INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_anteriores, dados_novos)
    VALUES (NEW.id, NEW.cliente_id, v_autor, 'troca_ip',
      jsonb_build_object('ip_interno', OLD.ip_interno),
      jsonb_build_object('ip_interno', NEW.ip_interno));
  END IF;
  IF NEW.ativo IS DISTINCT FROM OLD.ativo THEN
    INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo)
    VALUES (NEW.id, NEW.cliente_id, v_autor,
      CASE WHEN NEW.ativo THEN 'maquina_reativada' ELSE 'maquina_desativada' END::tipo_evento_maquina);
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER maquinas_registrar_eventos
AFTER INSERT OR UPDATE ON maquinas
FOR EACH ROW EXECUTE FUNCTION maquinas_registrar_eventos();

-- A unit or sector with active machines cannot be deactivated (criterion 5).
-- SECURITY DEFINER so the check sees every machine, regardless of the caller's RLS.
CREATE FUNCTION impedir_desativacao_com_maquinas() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.ativo AND NOT NEW.ativo AND EXISTS (
    SELECT 1 FROM maquinas m
    WHERE m.ativo
      AND CASE TG_TABLE_NAME WHEN 'unidades' THEN m.unidade_id ELSE m.setor_id END = NEW.id
  ) THEN
    RAISE EXCEPTION '%_com_maquinas_ativas', TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER unidades_impedir_desativacao
BEFORE UPDATE OF ativo ON unidades
FOR EACH ROW EXECUTE FUNCTION impedir_desativacao_com_maquinas();

CREATE TRIGGER setores_impedir_desativacao
BEFORE UPDATE OF ativo ON setores
FOR EACH ROW EXECUTE FUNCTION impedir_desativacao_com_maquinas();

-- ---------- Row Level Security ----------
-- Contracts, tags, machine history and AnyDesk data are team-only. Customer users see
-- only their customer and, inside it, only the units explicitly linked to them.

CREATE POLICY clientes_inserir ON clientes FOR INSERT
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('cadastrar_clientes'));
CREATE POLICY clientes_alterar ON clientes FOR UPDATE
  USING (app_eh_equipe() AND app_tem_permissao('cadastrar_clientes') AND id IN (SELECT app_clientes_visiveis()))
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('cadastrar_clientes'));

CREATE POLICY unidades_gravar ON unidades FOR INSERT
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('cadastrar_clientes') AND cliente_id IN (SELECT app_clientes_visiveis()));
CREATE POLICY unidades_alterar ON unidades FOR UPDATE
  USING (app_eh_equipe() AND app_tem_permissao('cadastrar_clientes') AND cliente_id IN (SELECT app_clientes_visiveis()))
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('cadastrar_clientes') AND cliente_id IN (SELECT app_clientes_visiveis()));

ALTER TABLE setores ENABLE ROW LEVEL SECURITY;
CREATE POLICY setores_ler ON setores FOR SELECT
  USING (
    (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()))
    OR (app_usuario_tipo() = 'cliente' AND unidade_id IN (SELECT app_unidades_visiveis()))
  );
CREATE POLICY setores_gravar ON setores FOR INSERT
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('cadastrar_clientes') AND cliente_id IN (SELECT app_clientes_visiveis()));
CREATE POLICY setores_alterar ON setores FOR UPDATE
  USING (app_eh_equipe() AND app_tem_permissao('cadastrar_clientes') AND cliente_id IN (SELECT app_clientes_visiveis()))
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('cadastrar_clientes') AND cliente_id IN (SELECT app_clientes_visiveis()));

ALTER TABLE contratos ENABLE ROW LEVEL SECURITY;
CREATE POLICY contratos_ler ON contratos FOR SELECT
  USING (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));
CREATE POLICY contratos_gravar ON contratos FOR INSERT
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('cadastrar_clientes') AND cliente_id IN (SELECT app_clientes_visiveis()));
CREATE POLICY contratos_alterar ON contratos FOR UPDATE
  USING (app_eh_equipe() AND app_tem_permissao('cadastrar_clientes') AND cliente_id IN (SELECT app_clientes_visiveis()))
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('cadastrar_clientes') AND cliente_id IN (SELECT app_clientes_visiveis()));

ALTER TABLE maquinas ENABLE ROW LEVEL SECURITY;
CREATE POLICY maquinas_ler ON maquinas FOR SELECT
  USING (
    (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()))
    OR (
      app_usuario_tipo() = 'cliente'
      AND app_tem_permissao('ver_maquinas')
      AND unidade_id IN (SELECT app_unidades_visiveis())
    )
  );
CREATE POLICY maquinas_gravar ON maquinas FOR INSERT
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('cadastrar_maquinas') AND cliente_id IN (SELECT app_clientes_visiveis()));
CREATE POLICY maquinas_alterar ON maquinas FOR UPDATE
  USING (
    app_eh_equipe()
    AND (app_tem_permissao('editar_maquinas') OR app_tem_permissao('cadastrar_maquinas'))
    AND cliente_id IN (SELECT app_clientes_visiveis())
  )
  WITH CHECK (
    app_eh_equipe()
    AND (app_tem_permissao('editar_maquinas') OR app_tem_permissao('cadastrar_maquinas'))
    AND cliente_id IN (SELECT app_clientes_visiveis())
  );

ALTER TABLE tags ENABLE ROW LEVEL SECURITY;
CREATE POLICY tags_ler ON tags FOR SELECT
  USING (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));
CREATE POLICY tags_gravar ON tags FOR INSERT
  WITH CHECK (
    app_eh_equipe()
    AND (app_tem_permissao('editar_maquinas') OR app_tem_permissao('cadastrar_maquinas'))
    AND cliente_id IN (SELECT app_clientes_visiveis())
  );
CREATE POLICY tags_alterar ON tags FOR UPDATE
  USING (app_eh_equipe() AND app_tem_permissao('cadastrar_maquinas') AND cliente_id IN (SELECT app_clientes_visiveis()))
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('cadastrar_maquinas') AND cliente_id IN (SELECT app_clientes_visiveis()));

ALTER TABLE maquina_tags ENABLE ROW LEVEL SECURITY;
CREATE POLICY maquina_tags_ler ON maquina_tags FOR SELECT
  USING (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));
CREATE POLICY maquina_tags_gravar ON maquina_tags FOR INSERT
  WITH CHECK (
    app_eh_equipe()
    AND (app_tem_permissao('editar_maquinas') OR app_tem_permissao('cadastrar_maquinas'))
    AND cliente_id IN (SELECT app_clientes_visiveis())
  );
CREATE POLICY maquina_tags_remover ON maquina_tags FOR DELETE
  USING (
    app_eh_equipe()
    AND (app_tem_permissao('editar_maquinas') OR app_tem_permissao('cadastrar_maquinas'))
    AND cliente_id IN (SELECT app_clientes_visiveis())
  );

-- History: invisible to customer users (approved condition), insert-only for everyone.
ALTER TABLE eventos_maquina ENABLE ROW LEVEL SECURITY;
CREATE POLICY eventos_maquina_ler ON eventos_maquina FOR SELECT
  USING (app_eh_equipe() AND app_tem_permissao('ver_maquinas') AND cliente_id IN (SELECT app_clientes_visiveis()));
CREATE POLICY eventos_maquina_inserir ON eventos_maquina FOR INSERT
  WITH CHECK (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));

-- Portfolio and customer-user units: now managed with gerenciar_carteira (stage 2),
-- recorded in docs/etapa-1.md.
DROP POLICY usuario_carteira_ler ON usuario_carteira;
DROP POLICY usuario_carteira_gerenciar ON usuario_carteira;
CREATE POLICY usuario_carteira_ler ON usuario_carteira FOR SELECT
  USING (
    usuario_id = app_usuario_id()
    OR (
      (app_tem_permissao('gerenciar_carteira') OR app_tem_permissao('gerenciar_usuarios'))
      AND cliente_id IN (SELECT app_clientes_visiveis())
    )
  );
CREATE POLICY usuario_carteira_gerenciar ON usuario_carteira FOR ALL
  USING (app_tem_permissao('gerenciar_carteira') AND cliente_id IN (SELECT app_clientes_visiveis()))
  WITH CHECK (app_tem_permissao('gerenciar_carteira') AND cliente_id IN (SELECT app_clientes_visiveis()));

DROP POLICY usuario_cliente_unidades_gerenciar ON usuario_cliente_unidades;
CREATE POLICY usuario_cliente_unidades_gerenciar ON usuario_cliente_unidades FOR ALL
  USING (app_tem_permissao('gerenciar_carteira') AND cliente_id IN (SELECT app_clientes_visiveis()))
  WITH CHECK (app_tem_permissao('gerenciar_carteira') AND cliente_id IN (SELECT app_clientes_visiveis()));

-- ---------- Grants ----------
-- No DELETE on records: deletion is logical (ativo = false); physical deletion only by
-- the retention policy. History tables: SELECT and INSERT only.

GRANT SELECT, INSERT, UPDATE ON clientes, unidades, setores, contratos, maquinas, tags TO glpi_app;
GRANT SELECT, INSERT, DELETE ON maquina_tags TO glpi_app;
GRANT SELECT, INSERT ON eventos_maquina TO glpi_app;

REVOKE ALL ON FUNCTION impedir_desativacao_com_maquinas() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_eh_equipe(), app_eh_dono(text) TO glpi_app;
