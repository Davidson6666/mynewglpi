-- Security layer: request context, RLS helpers, policies, grants and insert-only history.
--
-- The API connects as glpi_app (not owner, no BYPASSRLS), so RLS always applies to it.
-- Each authenticated request runs inside a transaction that sets
--   set_config('app.usuario_id', '<uuid>', true)
-- and every policy derives visibility from that id alone, reading permissions from the
-- database. The application never tells the database which customers a user may see.
--
-- Helper functions are SECURITY DEFINER (run as glpi_owner, which bypasses RLS) so that
-- policies can read permission tables without recursion. They pin search_path.

-- ---------- Request context ----------

CREATE FUNCTION app_usuario_id() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('app.usuario_id', true), '')::uuid $$;

CREATE FUNCTION app_usuario_tipo() RETURNS tipo_usuario
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$ SELECT tipo FROM usuarios WHERE id = app_usuario_id() AND ativo $$;

-- Effective permissions: profile permissions UNION individual grants EXCEPT individual
-- revocations (revocation wins). Mirrors permissoesEfetivas() in @glpi/shared.
CREATE FUNCTION app_permissoes() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH u AS (SELECT id FROM usuarios WHERE id = app_usuario_id() AND ativo),
  ind AS (
    SELECT pm.codigo, upm.concedida
    FROM u
    JOIN usuario_permissoes upm ON upm.usuario_id = u.id
    JOIN permissoes pm ON pm.id = upm.permissao_id
  )
  SELECT coalesce(array_agg(codigo ORDER BY codigo), '{}') FROM (
    (
      SELECT pm.codigo
      FROM u
      JOIN usuario_perfis up ON up.usuario_id = u.id
      JOIN perfil_permissoes pp ON pp.perfil_id = up.perfil_id
      JOIN permissoes pm ON pm.id = pp.permissao_id
      UNION
      SELECT codigo FROM ind WHERE concedida
    )
    EXCEPT
    SELECT codigo FROM ind WHERE NOT concedida
  ) efetivas
$$;

CREATE FUNCTION app_tem_permissao(p_codigo text) RETURNS boolean
LANGUAGE sql STABLE
AS $$ SELECT p_codigo = ANY (app_permissoes()) $$;

-- Customers the current user may see.
--   customer user: only customers linked in usuario_cliente (never widened by permissions)
--   team user:     all with ver_todos_clientes; portfolio with ver_clientes_carteira
CREATE FUNCTION app_clientes_visiveis() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT uc.cliente_id
  FROM usuario_cliente uc
  WHERE app_usuario_tipo() = 'cliente' AND uc.usuario_id = app_usuario_id()
  UNION
  SELECT c.id
  FROM clientes c
  WHERE app_usuario_tipo() = 'equipe' AND app_tem_permissao('ver_todos_clientes')
  UNION
  SELECT ca.cliente_id
  FROM usuario_carteira ca
  WHERE app_usuario_tipo() = 'equipe'
    AND app_tem_permissao('ver_clientes_carteira')
    AND ca.usuario_id = app_usuario_id()
$$;

-- Units the current user may see. Customer users: only units listed explicitly.
CREATE FUNCTION app_unidades_visiveis() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT ucu.unidade_id
  FROM usuario_cliente_unidades ucu
  WHERE app_usuario_tipo() = 'cliente' AND ucu.usuario_id = app_usuario_id()
  UNION
  SELECT un.id
  FROM unidades un
  WHERE app_usuario_tipo() = 'equipe' AND un.cliente_id IN (SELECT app_clientes_visiveis())
$$;

-- ---------- Invitation acceptance (anonymous, so it cannot rely on app.usuario_id) ----------

CREATE FUNCTION consultar_convite(p_token_hash text)
RETURNS TABLE (email text, valido boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT c.email, (c.usado_em IS NULL AND c.expira_em > now())
  FROM convites c
  WHERE c.token_hash = p_token_hash
$$;

-- Consumes the invitation and creates the user atomically. Returns NULL when the
-- invitation is unknown, expired or already used. The single UPDATE guarantees single use.
CREATE FUNCTION aceitar_convite(p_token_hash text, p_nome text, p_senha_hash text, p_ip inet)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_convite convites;
  v_usuario_id uuid;
BEGIN
  UPDATE convites SET usado_em = now()
  WHERE token_hash = p_token_hash AND usado_em IS NULL AND expira_em > now()
  RETURNING * INTO v_convite;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  INSERT INTO usuarios (nome, email, senha_hash, tipo)
  VALUES (
    p_nome,
    v_convite.email,
    p_senha_hash,
    CASE WHEN v_convite.cliente_id IS NULL THEN 'equipe' ELSE 'cliente' END::tipo_usuario
  )
  RETURNING id INTO v_usuario_id;

  INSERT INTO usuario_perfis (usuario_id, perfil_id) VALUES (v_usuario_id, v_convite.perfil_id);

  IF v_convite.cliente_id IS NOT NULL THEN
    INSERT INTO usuario_cliente (usuario_id, cliente_id)
    VALUES (v_usuario_id, v_convite.cliente_id);
  END IF;

  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, ip)
  VALUES (v_usuario_id, 'convite_aceito', 'convites', v_convite.id, v_convite.cliente_id, p_ip);

  RETURN v_usuario_id;
END
$$;

-- ---------- auditoria.detalhes: fixed key list (mirrors detalhesAuditoriaSchema) ----------

CREATE FUNCTION auditoria_detalhes_validos(d jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE
    WHEN d IS NULL THEN true
    WHEN jsonb_typeof(d) <> 'object' THEN false
    ELSE NOT EXISTS (
      SELECT 1 FROM jsonb_object_keys(d) k
      WHERE k NOT IN (
        'motivo', 'perfis_antes', 'perfis_depois',
        'permissoes_antes', 'permissoes_depois', 'dispositivo_novo'
      )
    )
  END
$$;

ALTER TABLE auditoria
  ADD CONSTRAINT auditoria_detalhes_chaves CHECK (auditoria_detalhes_validos(detalhes));

-- ---------- Row Level Security ----------

ALTER TABLE clientes ENABLE ROW LEVEL SECURITY;
CREATE POLICY clientes_ler ON clientes FOR SELECT
  USING (id IN (SELECT app_clientes_visiveis()));
-- Write policies for clientes/unidades come with the stage 2 screens.

ALTER TABLE unidades ENABLE ROW LEVEL SECURITY;
CREATE POLICY unidades_ler ON unidades FOR SELECT
  USING (id IN (SELECT app_unidades_visiveis()));

ALTER TABLE usuario_cliente ENABLE ROW LEVEL SECURITY;
CREATE POLICY usuario_cliente_ler ON usuario_cliente FOR SELECT
  USING (cliente_id IN (SELECT app_clientes_visiveis()));
CREATE POLICY usuario_cliente_gerenciar ON usuario_cliente FOR ALL
  USING (app_tem_permissao('gerenciar_usuarios') AND cliente_id IN (SELECT app_clientes_visiveis()))
  WITH CHECK (app_tem_permissao('gerenciar_usuarios') AND cliente_id IN (SELECT app_clientes_visiveis()));

ALTER TABLE usuario_cliente_unidades ENABLE ROW LEVEL SECURITY;
CREATE POLICY usuario_cliente_unidades_ler ON usuario_cliente_unidades FOR SELECT
  USING (cliente_id IN (SELECT app_clientes_visiveis()));
CREATE POLICY usuario_cliente_unidades_gerenciar ON usuario_cliente_unidades FOR ALL
  USING (app_tem_permissao('gerenciar_usuarios') AND cliente_id IN (SELECT app_clientes_visiveis()))
  WITH CHECK (app_tem_permissao('gerenciar_usuarios') AND cliente_id IN (SELECT app_clientes_visiveis()));

ALTER TABLE usuario_carteira ENABLE ROW LEVEL SECURITY;
CREATE POLICY usuario_carteira_ler ON usuario_carteira FOR SELECT
  USING (
    usuario_id = app_usuario_id()
    OR (app_tem_permissao('gerenciar_usuarios') AND cliente_id IN (SELECT app_clientes_visiveis()))
  );
CREATE POLICY usuario_carteira_gerenciar ON usuario_carteira FOR ALL
  USING (app_tem_permissao('gerenciar_usuarios') AND cliente_id IN (SELECT app_clientes_visiveis()))
  WITH CHECK (app_tem_permissao('gerenciar_usuarios') AND cliente_id IN (SELECT app_clientes_visiveis()));

-- Inviting a customer user requires visibility over that customer.
ALTER TABLE convites ENABLE ROW LEVEL SECURITY;
CREATE POLICY convites_gerenciar ON convites FOR ALL
  USING (
    (app_tem_permissao('convidar_usuarios') OR app_tem_permissao('gerenciar_usuarios'))
    AND (cliente_id IS NULL OR cliente_id IN (SELECT app_clientes_visiveis()))
  )
  WITH CHECK (
    (app_tem_permissao('convidar_usuarios') OR app_tem_permissao('gerenciar_usuarios'))
    AND (cliente_id IS NULL OR cliente_id IN (SELECT app_clientes_visiveis()))
  );

-- Anyone may write an audit record (including anonymous failed logins); reading needs ver_auditoria.
ALTER TABLE auditoria ENABLE ROW LEVEL SECURITY;
CREATE POLICY auditoria_inserir ON auditoria FOR INSERT WITH CHECK (true);
CREATE POLICY auditoria_ler ON auditoria FOR SELECT
  USING (
    app_tem_permissao('ver_auditoria')
    AND (cliente_id IS NULL OR cliente_id IN (SELECT app_clientes_visiveis()))
  );

-- ---------- Grants for the application role ----------
-- Explicit per table on purpose (no default privileges), so a new history table never
-- inherits UPDATE/DELETE by accident.

GRANT USAGE ON SCHEMA public TO glpi_app;

-- Reference data: maintained by migrations/seed only.
GRANT SELECT ON perfis, permissoes, perfil_permissoes TO glpi_app;

GRANT SELECT ON clientes, unidades TO glpi_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  usuarios, usuario_perfis, usuario_permissoes, usuario_carteira, usuario_cliente,
  usuario_cliente_unidades, convites, sessoes_login, redefinicoes_senha, tentativas_login
TO glpi_app;

-- History: insert only (CLAUDE.md §5).
GRANT SELECT, INSERT ON auditoria TO glpi_app;

REVOKE ALL ON FUNCTION
  app_usuario_tipo(), app_permissoes(), app_clientes_visiveis(), app_unidades_visiveis(),
  consultar_convite(text), aceitar_convite(text, text, text, inet)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app_usuario_id(), app_usuario_tipo(), app_permissoes(), app_tem_permissao(text),
  app_clientes_visiveis(), app_unidades_visiveis(), auditoria_detalhes_validos(jsonb),
  consultar_convite(text), aceitar_convite(text, text, text, inet)
TO glpi_app;
