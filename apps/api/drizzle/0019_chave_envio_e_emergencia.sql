ALTER TABLE "chamados" ADD COLUMN "chave_envio" uuid;--> statement-breakpoint
ALTER TABLE "preferencias_aviso" ADD COLUMN "avisos_equipe" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "chamados_chave_envio_unica" ON "chamados" USING btree ("cliente_id","solicitante_id","chave_envio") WHERE "chamados"."chave_envio" is not null;


-- ==========================================================================================
-- Step 11 follow-ups and step 12 (docs/etapa-4.md).
-- ==========================================================================================

-- ---------- Send key: the customer cannot change it after the ticket exists ----------
CREATE OR REPLACE FUNCTION chamados_restringir_cliente() RETURNS trigger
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
    -- Customer limits: title up to 80 characters (the team may use up to 120).
    IF length(NEW.titulo) > 80 OR length(NEW.descricao) > 5000 THEN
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

    -- 20 tickets per user per rolling hour (approved limit), checked here in the database.
    -- The lock serializes concurrent requests of the same user so the count cannot be raced.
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
    OR NEW.contato_retorno IS DISTINCT FROM OLD.contato_retorno
    OR NEW.prazo_primeiro_atendimento IS DISTINCT FROM OLD.prazo_primeiro_atendimento
    OR NEW.responsavel_id IS DISTINCT FROM OLD.responsavel_id
    OR NEW.aberto_em IS DISTINCT FROM OLD.aberto_em
    OR NEW.primeiro_atendimento_em IS DISTINCT FROM OLD.primeiro_atendimento_em
    OR NEW.resumo_solucao IS DISTINCT FROM OLD.resumo_solucao
    OR NEW.chave_envio IS DISTINCT FROM OLD.chave_envio
    OR NEW.chamado_origem_id IS DISTINCT FROM OLD.chamado_origem_id THEN
    RAISE EXCEPTION 'chamado_cliente_campos' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;

-- ---------- Notices: the customer manager's optional "my team" switch ----------
CREATE OR REPLACE FUNCTION chamado_avisar_cliente() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_tipo tipo_notificacao;
  v_cat text;
  v_detalhe text;
  v_autor_tipo text;
  c chamados%ROWTYPE;
  r record;
  v_email boolean;
BEGIN
  IF NEW.tipo = 'status_alterado' THEN
    v_tipo := 'status_alterado';
    v_cat := 'status';
    v_detalhe := NEW.dados ->> 'para';
  ELSIF NEW.tipo = 'comentario' AND coalesce(NEW.dados ->> 'interno', 'true') = 'false' THEN
    v_tipo := 'comentario';
    v_cat := 'resposta';
    v_detalhe := NULL;
  ELSE
    RETURN NEW;
  END IF;

  IF NEW.autor_id IS NOT NULL THEN
    SELECT tipo::text INTO v_autor_tipo FROM usuarios WHERE id = NEW.autor_id;
    IF v_autor_tipo IS DISTINCT FROM 'equipe' THEN
      RETURN NEW;
    END IF;
  END IF;

  SELECT * INTO c FROM chamados WHERE id = NEW.chamado_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  FOR r IN
    SELECT u.id
    FROM usuarios u
    WHERE u.ativo
      AND u.tipo = 'cliente'
      AND (
        u.id = c.solicitante_id
        OR u.id IN (SELECT app_solicitantes_da_cadeia(c.chamado_origem_id))
        OR (
          -- The customer manager hears about colleagues' tickets only if they turned it on
          -- (off by default), and only for tickets of a unit released to them.
          c.unidade_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM usuario_cliente g
            WHERE g.usuario_id = u.id AND g.cliente_id = c.cliente_id AND g.e_gestor_do_cliente
          )
          AND coalesce((SELECT p.avisos_equipe FROM preferencias_aviso p WHERE p.usuario_id = u.id), false)
        )
      )
      AND EXISTS (
        SELECT 1 FROM usuario_cliente uc
        WHERE uc.usuario_id = u.id AND uc.cliente_id = c.cliente_id
      )
      AND (
        c.unidade_id IS NULL
        OR EXISTS (
          SELECT 1 FROM usuario_cliente_unidades x
          WHERE x.usuario_id = u.id AND x.cliente_id = c.cliente_id AND x.unidade_id = c.unidade_id
        )
      )
      AND (
        EXISTS (
          SELECT 1 FROM usuario_perfis up
          JOIN perfil_permissoes pp ON pp.perfil_id = up.perfil_id
          JOIN permissoes pm ON pm.id = pp.permissao_id
          WHERE up.usuario_id = u.id AND pm.codigo = 'ver_chamados'
        )
        OR EXISTS (
          SELECT 1 FROM usuario_permissoes x JOIN permissoes pm ON pm.id = x.permissao_id
          WHERE x.usuario_id = u.id AND pm.codigo = 'ver_chamados' AND x.concedida
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM usuario_permissoes x JOIN permissoes pm ON pm.id = x.permissao_id
        WHERE x.usuario_id = u.id AND pm.codigo = 'ver_chamados' AND NOT x.concedida
      )
  LOOP
    INSERT INTO notificacoes (destinatario_id, cliente_id, canal, tipo, referencia_id, status, enviada_em, detalhe)
    VALUES (r.id, c.cliente_id, 'painel', v_tipo, c.id, 'enviada', now(), v_detalhe);

    SELECT CASE v_cat WHEN 'status' THEN p.email_status ELSE p.email_resposta END
      INTO v_email FROM preferencias_aviso p WHERE p.usuario_id = r.id;
    IF coalesce(v_email, true) THEN
      INSERT INTO notificacoes (destinatario_id, cliente_id, canal, tipo, referencia_id, status, proxima_tentativa_em, detalhe)
      VALUES (r.id, c.cliente_id, 'email', v_tipo, c.id, 'pendente', now(), v_detalhe);
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;

-- ---------- Public emergency page: the narrowest possible readers ----------
-- The page has no login, so nobody is "the current user". These two functions return ONLY the
-- opening hours and the next closed holidays: no customer, ticket, machine or user data.
CREATE FUNCTION publico_horarios_atendimento()
RETURNS TABLE (dia_semana smallint, inicio time, fim time, pausa_inicio time, pausa_fim time)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT h.dia_semana, h.inicio, h.fim, h.pausa_inicio, h.pausa_fim
  FROM horarios_expediente h ORDER BY h.dia_semana
$$;

CREATE FUNCTION publico_feriados_fechados()
RETURNS TABLE (data date, descricao text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT f.data, f.descricao
  FROM feriados f
  WHERE f.tipo = 'fechado' AND f.data >= (now() AT TIME ZONE 'America/Sao_Paulo')::date
  ORDER BY f.data LIMIT 5
$$;

REVOKE ALL ON FUNCTION publico_horarios_atendimento(), publico_feriados_fechados() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION publico_horarios_atendimento(), publico_feriados_fechados() TO glpi_app;
