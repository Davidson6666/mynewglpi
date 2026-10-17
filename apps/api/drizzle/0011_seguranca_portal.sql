-- Stage 4 security layer: customer portal (docs/etapa-4.md). Same model as before:
-- visibility derives from app.usuario_id only. Decisions approved by David on 2026-10-16:
--   * a common customer user sees only the tickets they opened;
--   * the customer manager (usuario_cliente.e_gestor_do_cliente) sees every ticket of the
--     units released to them; nobody sees tickets of units not released to them;
--   * gerenciar_equipe_cliente comes only from the manager link, scoped to that customer.
-- New enum values added by 0010 are compared as text here: migrations run in one
-- transaction and PostgreSQL forbids using a freshly added enum value in it.

-- ---------- Helpers ----------

CREATE FUNCTION app_eh_cliente() RETURNS boolean
LANGUAGE sql STABLE
AS $$ SELECT coalesce(app_usuario_tipo() = 'cliente', false) $$;

-- Customers for which the current (customer) user is the manager.
CREATE FUNCTION app_clientes_gestor() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT uc.cliente_id
  FROM usuario_cliente uc
  WHERE app_usuario_tipo() = 'cliente'
    AND uc.usuario_id = app_usuario_id()
    AND uc.e_gestor_do_cliente
$$;

-- True when p_usuario is an active-or-inactive customer user linked to p_cliente.
CREATE FUNCTION app_usuario_do_cliente(p_usuario uuid, p_cliente uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM usuarios u JOIN usuario_cliente uc ON uc.usuario_id = u.id
    WHERE u.id = p_usuario AND u.tipo = 'cliente' AND uc.cliente_id = p_cliente
  )
$$;

-- True when p_usuario is an active team user (notification recipients written by customers).
CREATE FUNCTION app_usuario_eh_equipe(p_usuario uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM usuarios WHERE id = p_usuario AND tipo = 'equipe' AND ativo) $$;

-- Effective permissions. Same as before, plus: gerenciar_equipe_cliente is never taken from
-- profiles or individual grants; it is added only for an active customer user who is the
-- manager of at least one customer. Mirrors permissoesEfetivas() in @glpi/shared.
CREATE OR REPLACE FUNCTION app_permissoes() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH u AS (SELECT id, tipo FROM usuarios WHERE id = app_usuario_id() AND ativo),
  ind AS (
    SELECT pm.codigo, upm.concedida
    FROM u
    JOIN usuario_permissoes upm ON upm.usuario_id = u.id
    JOIN permissoes pm ON pm.id = upm.permissao_id
  )
  SELECT coalesce(array_agg(codigo ORDER BY codigo), '{}') FROM (
    (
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
      EXCEPT
      SELECT 'gerenciar_equipe_cliente'
    )
    UNION
    SELECT 'gerenciar_equipe_cliente'
    FROM u
    WHERE u.tipo = 'cliente'
      AND EXISTS (
        SELECT 1 FROM usuario_cliente uc WHERE uc.usuario_id = u.id AND uc.e_gestor_do_cliente
      )
  ) efetivas
$$;

-- Ticket visibility for customer users (criteria 1 to 3 of docs/etapa-4.md).
-- A ticket without a unit is visible only to its requester.
CREATE FUNCTION app_chamado_visivel_cliente(p_cliente uuid, p_unidade uuid, p_solicitante uuid)
RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT coalesce(
    app_eh_cliente()
    AND app_tem_permissao('ver_chamados')
    AND p_cliente IN (SELECT app_clientes_visiveis())
    AND (
      (
        p_unidade IN (SELECT app_unidades_visiveis())
        AND (p_solicitante = app_usuario_id() OR p_cliente IN (SELECT app_clientes_gestor()))
      )
      OR (p_unidade IS NULL AND p_solicitante = app_usuario_id())
    ),
    false
  )
$$;

-- ---------- Tickets ----------

-- Same check by ticket id, for policies on chamados itself (a subquery on chamados inside a
-- chamados policy would recurse). Reads the row as owner, then applies the customer rule.
CREATE FUNCTION app_chamado_id_visivel_cliente(p_chamado uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT coalesce(
    (SELECT app_chamado_visivel_cliente(c.cliente_id, c.unidade_id, c.solicitante_id)
     FROM chamados c WHERE c.id = p_chamado),
    false
  )
$$;

DROP POLICY chamados_ler ON chamados;
CREATE POLICY chamados_ler ON chamados FOR SELECT
  USING (
    (app_eh_equipe() AND (cliente_id IN (SELECT app_clientes_visiveis()) OR id IN (SELECT app_chamados_atendidos())))
    OR app_chamado_visivel_cliente(cliente_id, unidade_id, solicitante_id)
  );

-- Customer opens a ticket: as themself, in a released unit, with a visible machine.
CREATE POLICY chamados_cliente_abrir ON chamados FOR INSERT
  WITH CHECK (
    app_eh_cliente()
    AND app_tem_permissao('abrir_chamados')
    AND solicitante_id = app_usuario_id()
    AND cliente_id IN (SELECT app_clientes_visiveis())
    AND unidade_id IN (SELECT app_unidades_visiveis())
    AND (maquina_id IS NULL OR maquina_id IN (SELECT id FROM maquinas))
    AND (chamado_origem_id IS NULL OR app_chamado_id_visivel_cliente(chamado_origem_id))
  );

-- Customer confirms or reopens a visible ticket. Which columns and transitions are allowed
-- is enforced by the chamados_restringir_cliente trigger.
CREATE POLICY chamados_cliente_confirmar ON chamados FOR UPDATE
  USING (app_chamado_visivel_cliente(cliente_id, unidade_id, solicitante_id))
  WITH CHECK (app_chamado_visivel_cliente(cliente_id, unidade_id, solicitante_id));

-- SECURITY DEFINER: counts the user's tickets and reads the machine regardless of RLS.
-- Applies only when the current user is a customer (owner fixtures and jobs have no user).
CREATE FUNCTION chamados_restringir_cliente() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_maquina maquinas;
  v_recentes integer;
BEGIN
  IF coalesce(app_usuario_tipo() <> 'cliente', true) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'aberto' OR NEW.responsavel_id IS NOT NULL OR NEW.urgencia_confirmada IS NOT NULL
      OR NEW.primeiro_atendimento_em IS NOT NULL OR NEW.resolvido_em IS NOT NULL
      OR NEW.fechado_em IS NOT NULL OR NEW.prazo_confirmacao IS NOT NULL
      OR NEW.resumo_solucao IS NOT NULL OR NEW.reaberturas <> 0 THEN
      RAISE EXCEPTION 'chamado_cliente_campos' USING ERRCODE = '42501';
    END IF;
    NEW.aberto_em := now();

    IF NEW.maquina_id IS NOT NULL THEN
      SELECT * INTO v_maquina FROM maquinas WHERE id = NEW.maquina_id;
      IF v_maquina.unidade_id IS DISTINCT FROM NEW.unidade_id
        OR (NEW.setor_id IS NOT NULL AND NEW.setor_id IS DISTINCT FROM v_maquina.setor_id) THEN
        RAISE EXCEPTION 'chamado_cliente_maquina' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.setor_id IS NOT NULL THEN
      RAISE EXCEPTION 'chamado_cliente_campos' USING ERRCODE = '42501';
    END IF;

    -- 20 tickets per user per rolling hour (approved limit). The lock serializes
    -- concurrent requests of the same user so the count cannot be raced.
    PERFORM pg_advisory_xact_lock(hashtext('chamados_por_hora:' || NEW.solicitante_id::text));
    SELECT count(*) INTO v_recentes FROM chamados
    WHERE solicitante_id = NEW.solicitante_id AND aberto_em > now() - interval '1 hour';
    IF v_recentes >= 20 THEN
      RAISE EXCEPTION 'limite_chamados_hora' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE: only confirming (resolvido -> fechado) or reopening (from resolvido/fechado).
  IF OLD.status NOT IN ('resolvido', 'fechado')
    OR NEW.status NOT IN ('fechado', 'aberto', 'em_atendimento')
    OR NEW.status = OLD.status THEN
    RAISE EXCEPTION 'chamado_cliente_transicao' USING ERRCODE = '42501';
  END IF;
  IF NEW.reaberturas NOT IN (OLD.reaberturas, OLD.reaberturas + 1)
    OR NEW.unidade_id IS DISTINCT FROM OLD.unidade_id
    OR NEW.setor_id IS DISTINCT FROM OLD.setor_id
    OR NEW.maquina_id IS DISTINCT FROM OLD.maquina_id
    OR NEW.solicitante_id IS DISTINCT FROM OLD.solicitante_id
    OR NEW.solicitante_nome IS DISTINCT FROM OLD.solicitante_nome
    OR NEW.titulo IS DISTINCT FROM OLD.titulo
    OR NEW.descricao IS DISTINCT FROM OLD.descricao
    OR NEW.urgencia_declarada IS DISTINCT FROM OLD.urgencia_declarada
    OR NEW.urgencia_confirmada IS DISTINCT FROM OLD.urgencia_confirmada
    OR NEW.categoria_id IS DISTINCT FROM OLD.categoria_id
    OR NEW.responsavel_id IS DISTINCT FROM OLD.responsavel_id
    OR NEW.aberto_em IS DISTINCT FROM OLD.aberto_em
    OR NEW.primeiro_atendimento_em IS DISTINCT FROM OLD.primeiro_atendimento_em
    OR NEW.resumo_solucao IS DISTINCT FROM OLD.resumo_solucao
    OR NEW.chamado_origem_id IS DISTINCT FROM OLD.chamado_origem_id THEN
    RAISE EXCEPTION 'chamado_cliente_campos' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER chamados_restringir_cliente
BEFORE INSERT OR UPDATE ON chamados
FOR EACH ROW EXECUTE FUNCTION chamados_restringir_cliente();

-- ---------- Ticket children ----------

-- Customers read only the timeline events listed in EVENTOS_VISIVEIS_CLIENTE and write only
-- their own confirmation/reopening events.
DROP POLICY chamado_eventos_ler ON chamado_eventos;
CREATE POLICY chamado_eventos_ler ON chamado_eventos FOR SELECT
  USING (
    chamado_id IN (SELECT id FROM chamados)
    AND (
      app_eh_equipe()
      OR (
        app_eh_cliente()
        AND tipo IN ('aberto', 'status_alterado', 'resolvido', 'confirmado',
                     'fechado_automaticamente', 'reaberto', 'reaberto_como_novo')
      )
    )
  );
CREATE POLICY chamado_eventos_cliente_inserir ON chamado_eventos FOR INSERT
  WITH CHECK (
    app_eh_cliente()
    AND autor_id = app_usuario_id()
    AND tipo IN ('confirmado', 'reaberto', 'reaberto_como_novo')
    AND chamado_id IN (SELECT id FROM chamados)
  );

-- Customer comments are always public (interno = false). Reading was already filtered.
CREATE POLICY chamado_comentarios_cliente_inserir ON chamado_comentarios FOR INSERT
  WITH CHECK (
    app_eh_cliente()
    AND autor_id = app_usuario_id()
    AND interno = false
    AND chamado_id IN (SELECT id FROM chamados)
  );

-- Visit date for "Visita marcada para ..." (the customer API selects only agendada_para).
CREATE POLICY visitas_cliente_ler ON visitas FOR SELECT
  USING (app_eh_cliente() AND chamado_id IN (SELECT id FROM chamados));

-- ---------- Attachments ----------
-- Visible with the ticket. Inserted as pendente by the uploader; never updated or deleted by
-- the application. Only glpi_sistema (verification job) sets the verification result.

ALTER TABLE chamado_anexos ENABLE ROW LEVEL SECURITY;
CREATE POLICY chamado_anexos_ler ON chamado_anexos FOR SELECT
  USING (chamado_id IN (SELECT id FROM chamados));
CREATE POLICY chamado_anexos_inserir ON chamado_anexos FOR INSERT
  WITH CHECK (
    enviado_por_id = app_usuario_id()
    AND status_verificacao = 'pendente'
    AND chamado_id IN (SELECT id FROM chamados)
    AND (app_eh_equipe() OR (app_eh_cliente() AND app_tem_permissao('ver_chamados')))
  );

-- Limits approved on 2026-10-16 (mirrors LIMITES_ANEXO): 10 MB per file, 5 files and
-- 25 MB per ticket. Blocked files still count, so retrying malware cannot bypass the limit.
CREATE FUNCTION chamado_anexos_limites() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_qtd integer;
  v_total bigint;
BEGIN
  IF NEW.tamanho > 10 * 1024 * 1024 THEN
    RAISE EXCEPTION 'anexo_grande_demais' USING ERRCODE = 'P0001';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('anexos:' || NEW.chamado_id::text));
  SELECT count(*), coalesce(sum(tamanho), 0) INTO v_qtd, v_total
  FROM chamado_anexos WHERE chamado_id = NEW.chamado_id;
  IF v_qtd >= 5 THEN
    RAISE EXCEPTION 'anexos_por_chamado' USING ERRCODE = 'P0001';
  END IF;
  IF v_total + NEW.tamanho > 25 * 1024 * 1024 THEN
    RAISE EXCEPTION 'anexos_tamanho_chamado' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER chamado_anexos_limites
BEFORE INSERT ON chamado_anexos
FOR EACH ROW EXECUTE FUNCTION chamado_anexos_limites();

-- The verification result is written once: pendente -> aprovado | bloqueado. Nothing else
-- in the row ever changes.
CREATE FUNCTION chamado_anexos_verificacao_unica() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status_verificacao <> 'pendente' OR NEW.status_verificacao = 'pendente'
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.chamado_id IS DISTINCT FROM OLD.chamado_id
    OR NEW.cliente_id IS DISTINCT FROM OLD.cliente_id
    OR NEW.enviado_por_id IS DISTINCT FROM OLD.enviado_por_id
    OR NEW.nome_original IS DISTINCT FROM OLD.nome_original
    OR NEW.arquivo_storage_key IS DISTINCT FROM OLD.arquivo_storage_key
    OR NEW.tipo_mime IS DISTINCT FROM OLD.tipo_mime
    OR NEW.tamanho IS DISTINCT FROM OLD.tamanho
    OR NEW.metadados_removidos_em IS DISTINCT FROM OLD.metadados_removidos_em
    OR NEW.criado_em IS DISTINCT FROM OLD.criado_em THEN
    RAISE EXCEPTION 'anexo_imutavel' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER chamado_anexos_verificacao_unica
BEFORE UPDATE ON chamado_anexos
FOR EACH ROW EXECUTE FUNCTION chamado_anexos_verificacao_unica();

CREATE TRIGGER chamado_anexos_sem_exclusao
BEFORE DELETE ON chamado_anexos
FOR EACH ROW EXECUTE FUNCTION chamado_anexos_verificacao_unica();

-- ---------- LGPD requests ----------
-- A customer user creates requests about themself and sees only their own. The team with
-- atender_solicitacoes_lgpd reads and updates status/conclusion/notes; every update is
-- written to the audit by the database. No DELETE.

ALTER TABLE solicitacoes_lgpd ENABLE ROW LEVEL SECURITY;
CREATE POLICY solicitacoes_lgpd_ler ON solicitacoes_lgpd FOR SELECT
  USING (
    (app_eh_cliente() AND usuario_id = app_usuario_id())
    OR (
      app_eh_equipe()
      AND app_tem_permissao('atender_solicitacoes_lgpd')
      AND cliente_id IN (SELECT app_clientes_visiveis())
    )
  );
CREATE POLICY solicitacoes_lgpd_criar ON solicitacoes_lgpd FOR INSERT
  WITH CHECK (
    app_eh_cliente()
    AND usuario_id = app_usuario_id()
    AND cliente_id IN (SELECT app_clientes_visiveis())
    AND status = 'aberta'
    AND concluida_em IS NULL
    AND observacoes_internas IS NULL
  );
CREATE POLICY solicitacoes_lgpd_atender ON solicitacoes_lgpd FOR UPDATE
  USING (
    app_eh_equipe()
    AND app_tem_permissao('atender_solicitacoes_lgpd')
    AND cliente_id IN (SELECT app_clientes_visiveis())
  )
  WITH CHECK (
    app_eh_equipe()
    AND app_tem_permissao('atender_solicitacoes_lgpd')
    AND cliente_id IN (SELECT app_clientes_visiveis())
  );

CREATE FUNCTION solicitacoes_lgpd_atualizar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_alteracoes jsonb := '[]'::jsonb;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.cliente_id IS DISTINCT FROM OLD.cliente_id
    OR NEW.usuario_id IS DISTINCT FROM OLD.usuario_id
    OR NEW.tipo IS DISTINCT FROM OLD.tipo
    OR NEW.criada_em IS DISTINCT FROM OLD.criada_em THEN
    RAISE EXCEPTION 'solicitacao_imutavel' USING ERRCODE = '42501';
  END IF;
  IF OLD.status = 'concluida' THEN
    RAISE EXCEPTION 'solicitacao_concluida' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    v_alteracoes := v_alteracoes || jsonb_build_object(
      'campo', 'status', 'antes', OLD.status::text, 'depois', NEW.status::text);
  END IF;
  IF NEW.observacoes_internas IS DISTINCT FROM OLD.observacoes_internas THEN
    v_alteracoes := v_alteracoes || jsonb_build_object('campo', 'observacoes_internas', 'alterado', true);
  END IF;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, detalhes)
  VALUES (app_usuario_id(), 'solicitacao_lgpd_atualizada', 'solicitacoes_lgpd', NEW.id,
    NEW.cliente_id, jsonb_build_object('alteracoes', v_alteracoes));
  RETURN NEW;
END
$$;

CREATE TRIGGER solicitacoes_lgpd_atualizar
BEFORE UPDATE ON solicitacoes_lgpd
FOR EACH ROW EXECUTE FUNCTION solicitacoes_lgpd_atualizar();

-- ---------- Notifications written by customers ----------
-- Only ticket/LGPD notification types, addressed to the team group (NULL) or team users.

CREATE POLICY notificacoes_cliente_criar ON notificacoes FOR INSERT
  WITH CHECK (
    app_eh_cliente()
    AND tipo::text IN ('chamado_novo', 'chamado_critico', 'comentario', 'reaberto', 'solicitacao_lgpd')
    AND (destinatario_id IS NULL OR app_usuario_eh_equipe(destinatario_id))
    AND cliente_id IN (SELECT app_clientes_visiveis())
  );

-- ---------- Customer manager: team, invitations, "Acessos" panel ----------

-- Invitations by the customer manager: own customer only, customer profile only, and only
-- units released to the manager.
CREATE POLICY convites_gestor_ler ON convites FOR SELECT
  USING (app_eh_cliente() AND cliente_id IN (SELECT app_clientes_gestor()));
CREATE POLICY convites_gestor_criar ON convites FOR INSERT
  WITH CHECK (
    app_eh_cliente()
    AND criado_por_id = app_usuario_id()
    AND cliente_id IN (SELECT app_clientes_gestor())
    AND perfil_id IN (SELECT id FROM perfis WHERE codigo = 'cliente')
    AND cardinality(unidade_ids) > 0
    AND unidade_ids <@ ARRAY(SELECT app_unidades_visiveis())
  );

-- Invitation acceptance now also links the released units (composite FK keeps them inside
-- the invitation's customer).
CREATE OR REPLACE FUNCTION aceitar_convite(p_token_hash text, p_nome text, p_senha_hash text, p_ip inet)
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
    INSERT INTO usuario_cliente_unidades (usuario_id, cliente_id, unidade_id)
    SELECT DISTINCT v_usuario_id, v_convite.cliente_id, u FROM unnest(v_convite.unidade_ids) u;
  END IF;

  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, ip)
  VALUES (v_usuario_id, 'convite_aceito', 'convites', v_convite.id, v_convite.cliente_id, p_ip);

  RETURN v_usuario_id;
END
$$;

-- The customer manager deactivates a colleague: same customer, customer account, not
-- themself and not another manager. Sessions are revoked in the same transaction.
-- Returns false when the target is not allowed (the API answers "not found").
CREATE FUNCTION gestor_desativar_usuario(p_usuario uuid, p_ip inet) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_cliente uuid;
BEGIN
  IF p_usuario = app_usuario_id() THEN
    RETURN false;
  END IF;
  SELECT uc.cliente_id INTO v_cliente
  FROM usuario_cliente uc
  JOIN usuarios u ON u.id = uc.usuario_id
  WHERE uc.usuario_id = p_usuario
    AND u.tipo = 'cliente'
    AND NOT uc.e_gestor_do_cliente
    AND uc.cliente_id IN (SELECT app_clientes_gestor())
    AND app_tem_permissao('gerenciar_equipe_cliente')
  LIMIT 1;
  IF v_cliente IS NULL THEN
    RETURN false;
  END IF;

  UPDATE usuarios SET ativo = false WHERE id = p_usuario;
  UPDATE sessoes_login SET revogada_em = now() WHERE usuario_id = p_usuario AND revogada_em IS NULL;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, ip)
  VALUES (app_usuario_id(), 'usuario_desativado', 'usuarios', p_usuario, v_cliente, p_ip);
  RETURN true;
END
$$;

-- "Acessos" panel: the manager reads only the listed actions of customer users of their own
-- customer, never team actions.
CREATE POLICY auditoria_gestor_ler ON auditoria FOR SELECT
  USING (
    app_eh_cliente()
    AND cliente_id IN (SELECT app_clientes_gestor())
    AND acao::text IN ('login_sucesso', 'chamado_aberto', 'chamado_comentado',
                       'chamado_confirmado', 'chamado_reaberto', 'anexo_baixado')
    AND app_usuario_do_cliente(usuario_id, cliente_id)
  );

-- ---------- Grants ----------

GRANT SELECT, INSERT ON chamado_anexos TO glpi_app;
GRANT SELECT, INSERT, UPDATE ON solicitacoes_lgpd TO glpi_app;

-- Verification job: reads pending attachments and writes only the result columns.
GRANT SELECT ON chamado_anexos TO glpi_sistema;
GRANT UPDATE (status_verificacao, motivo_bloqueio, verificado_em) ON chamado_anexos TO glpi_sistema;

REVOKE ALL ON FUNCTION
  app_clientes_gestor(), app_usuario_do_cliente(uuid, uuid), app_usuario_eh_equipe(uuid),
  chamados_restringir_cliente(), chamado_anexos_limites(), solicitacoes_lgpd_atualizar(),
  gestor_desativar_usuario(uuid, inet)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app_eh_cliente(), app_clientes_gestor(), app_usuario_do_cliente(uuid, uuid),
  app_usuario_eh_equipe(uuid), app_chamado_visivel_cliente(uuid, uuid, uuid),
  app_chamado_id_visivel_cliente(uuid),
  gestor_desativar_usuario(uuid, inet)
TO glpi_app;
