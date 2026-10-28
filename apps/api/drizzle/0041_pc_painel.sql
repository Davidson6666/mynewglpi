ALTER TABLE "maquinas" ADD COLUMN "acesso_pc_revogado_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "maquinas" ADD COLUMN "acesso_pc_revogado_por_id" uuid;--> statement-breakpoint
ALTER TABLE "maquinas" ADD COLUMN "ultimo_acesso_pc_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "maquinas" ADD CONSTRAINT "maquinas_acesso_pc_revogado_por_id_usuarios_id_fk" FOREIGN KEY ("acesso_pc_revogado_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;

--> statement-breakpoint
-- The team panel of the portal of a computer (docs/acesso-pelo-pc.md): the team switches the access of ONE computer off (a lost or stolen
-- machine, a person who should not open tickets from it) and back on, and sees when it was last used. The application cannot write these
-- columns: they are read-only for it, like the other columns that come from the agent.
CREATE OR REPLACE FUNCTION maquinas_restringir_campos() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (NEW.serial_confirmado_digitado, NEW.serial_confirmado_coletado, NEW.serial_confirmado_em, NEW.serial_confirmado_por_id)
     IS DISTINCT FROM
     (OLD.serial_confirmado_digitado, OLD.serial_confirmado_coletado, OLD.serial_confirmado_em, OLD.serial_confirmado_por_id)
     AND coalesce(current_setting('app.confirmando_serial', true), '') <> 'on' THEN
    RAISE EXCEPTION 'maquina_campo_somente_leitura' USING ERRCODE = '42501';
  END IF;
  IF app_eh_dono('maquinas') THEN
    RETURN NEW;
  END IF;
  IF NEW.cliente_id IS DISTINCT FROM OLD.cliente_id THEN
    RAISE EXCEPTION 'maquina_cliente_imutavel' USING ERRCODE = '42501';
  END IF;
  IF (NEW.status_agente, NEW.ultimo_contato_em, NEW.campos_coletados, NEW.serial_coletado,
      NEW.serial_confirmado_digitado, NEW.serial_confirmado_coletado, NEW.serial_confirmado_em, NEW.serial_confirmado_por_id,
      NEW.pendente_aprovacao,
      NEW.acesso_pc_revogado_em, NEW.acesso_pc_revogado_por_id, NEW.ultimo_acesso_pc_em)
     IS DISTINCT FROM (OLD.status_agente, OLD.ultimo_contato_em, OLD.campos_coletados, OLD.serial_coletado,
      OLD.serial_confirmado_digitado, OLD.serial_confirmado_coletado, OLD.serial_confirmado_em, OLD.serial_confirmado_por_id,
      OLD.pendente_aprovacao,
      OLD.acesso_pc_revogado_em, OLD.acesso_pc_revogado_por_id, OLD.ultimo_acesso_pc_em) THEN
    RAISE EXCEPTION 'maquina_campo_somente_leitura' USING ERRCODE = '42501';
  END IF;
  IF NOT app_tem_permissao('cadastrar_maquinas')
     AND (NEW.nome, NEW.patrimonio, NEW.serial, NEW.nota_fiscal, NEW.garantia_ate, NEW.unidade_id, NEW.ativo)
         IS DISTINCT FROM
         (OLD.nome, OLD.patrimonio, OLD.serial, OLD.nota_fiscal, OLD.garantia_ate, OLD.unidade_id, OLD.ativo)
  THEN
    RAISE EXCEPTION 'maquina_campo_de_gestao' USING ERRCODE = '42501';
  END IF;
  NEW.campos_coletados := ARRAY(
    SELECT c FROM unnest(OLD.campos_coletados) c
    WHERE NOT (
      (c = 'serial' AND NEW.serial IS DISTINCT FROM OLD.serial)
      OR (c = 'usuario_atual' AND NEW.usuario_atual IS DISTINCT FROM OLD.usuario_atual)
      OR (c = 'sistema_operacional' AND NEW.sistema_operacional IS DISTINCT FROM OLD.sistema_operacional)
      OR (c = 'ip_interno' AND NEW.ip_interno IS DISTINCT FROM OLD.ip_interno)
      OR (c = 'anydesk_id' AND NEW.anydesk_id IS DISTINCT FROM OLD.anydesk_id)
    )
  );
  RETURN NEW;
END
$$;
--> statement-breakpoint

-- Switch it off: the access is marked, the technical user and its sessions end at once, and the links not yet used are deleted. Only the team
-- that may edit machines, and only for a customer it sees. Returns false for anything else (the API answers "not found").
CREATE FUNCTION pc_revogar_acesso(p_maquina uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_cliente uuid;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('editar_maquinas') THEN
    RETURN false;
  END IF;
  SELECT cliente_id INTO v_cliente FROM maquinas WHERE id = p_maquina AND cliente_id IN (SELECT app_clientes_visiveis());
  IF v_cliente IS NULL THEN
    RETURN false;
  END IF;
  UPDATE maquinas SET acesso_pc_revogado_em = now(), acesso_pc_revogado_por_id = app_usuario_id()
    WHERE id = p_maquina AND acesso_pc_revogado_em IS NULL;
  PERFORM pc_desligar(p_maquina);
  DELETE FROM links_pc WHERE maquina_id = p_maquina;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, detalhes)
  VALUES (app_usuario_id(), 'maquina_alterada', 'maquinas', p_maquina, v_cliente,
          jsonb_build_object('alteracoes', jsonb_build_array(jsonb_build_object('campo', 'acesso_pc', 'alterado', true))));
  RETURN true;
END
$$;
--> statement-breakpoint

-- Switch it on again: the next link asked by the agent turns the technical user back on.
CREATE FUNCTION pc_religar_acesso(p_maquina uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_cliente uuid;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('editar_maquinas') THEN
    RETURN false;
  END IF;
  SELECT cliente_id INTO v_cliente FROM maquinas WHERE id = p_maquina AND cliente_id IN (SELECT app_clientes_visiveis());
  IF v_cliente IS NULL THEN
    RETURN false;
  END IF;
  UPDATE maquinas SET acesso_pc_revogado_em = NULL, acesso_pc_revogado_por_id = NULL WHERE id = p_maquina;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, detalhes)
  VALUES (app_usuario_id(), 'maquina_alterada', 'maquinas', p_maquina, v_cliente,
          jsonb_build_object('alteracoes', jsonb_build_array(jsonb_build_object('campo', 'acesso_pc', 'alterado', true))));
  RETURN true;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pc_revogar_acesso(uuid), pc_religar_acesso(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pc_revogar_acesso(uuid), pc_religar_acesso(uuid) TO glpi_app;
--> statement-breakpoint

-- A switched-off computer gets no link (409 in the API; the agent only writes a line in its diary), and the last use is kept.
CREATE OR REPLACE FUNCTION agente_gerar_link_pc(p_token_hash text, p_impressao text, p_link_hash text, p_minutos integer) RETURNS timestamptz
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
  m maquinas;
  v_usuario uuid;
  v_expira timestamptz;
BEGIN
  IF a.id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO m FROM maquinas WHERE id = a.maquina_id;
  IF m.acesso_pc_revogado_em IS NOT NULL THEN
    RAISE EXCEPTION 'acesso_pc_revogado' USING ERRCODE = '42501';
  END IF;
  IF m.pendente_aprovacao THEN
    RAISE EXCEPTION 'maquina_nao_aprovada' USING ERRCODE = '42501';
  END IF;
  DELETE FROM links_pc WHERE maquina_id = m.id AND expira_em < now() - interval '1 hour';
  IF (SELECT count(*) FROM links_pc WHERE maquina_id = m.id AND criado_em > now() - interval '1 hour') >= 30 THEN
    RAISE EXCEPTION 'links_demais' USING ERRCODE = '53400';
  END IF;

  SELECT id INTO v_usuario FROM usuarios WHERE maquina_id = m.id;
  IF v_usuario IS NULL THEN
    INSERT INTO usuarios (nome, email, senha_hash, tipo, maquina_id)
    VALUES (m.nome, 'pc-' || m.id::text || '@pc.invalid', '!sem-senha', 'cliente', m.id)
    RETURNING id INTO v_usuario;
    INSERT INTO usuario_perfis (usuario_id, perfil_id) SELECT v_usuario, id FROM perfis WHERE codigo = 'cliente';
    INSERT INTO usuario_cliente (usuario_id, cliente_id) VALUES (v_usuario, m.cliente_id);
  ELSE
    UPDATE usuarios SET nome = m.nome, ativo = true WHERE id = v_usuario;
  END IF;
  DELETE FROM usuario_cliente_unidades WHERE usuario_id = v_usuario AND unidade_id <> m.unidade_id;
  INSERT INTO usuario_cliente_unidades (usuario_id, cliente_id, unidade_id)
  VALUES (v_usuario, m.cliente_id, m.unidade_id)
  ON CONFLICT DO NOTHING;

  v_expira := now() + make_interval(mins => p_minutos);
  INSERT INTO links_pc (maquina_id, cliente_id, token_hash, expira_em) VALUES (m.id, m.cliente_id, p_link_hash, v_expira);
  RETURN v_expira;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pc_consumir_link(p_link_hash text, p_ip inet, p_dispositivo text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  l links_pc;
  v_usuario uuid;
BEGIN
  IF p_dispositivo IS NULL OR p_dispositivo = '' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO l FROM links_pc WHERE token_hash = p_link_hash AND expira_em > now() FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF l.dispositivo_hash IS NOT NULL AND l.dispositivo_hash <> p_dispositivo THEN
    RETURN NULL;
  END IF;
  SELECT id INTO v_usuario FROM usuarios WHERE maquina_id = l.maquina_id AND ativo;
  IF v_usuario IS NULL THEN
    RETURN NULL;
  END IF;
  UPDATE links_pc SET usado_em = coalesce(usado_em, now()), dispositivo_hash = coalesce(dispositivo_hash, p_dispositivo) WHERE id = l.id;
  UPDATE maquinas SET ultimo_acesso_pc_em = now() WHERE id = l.maquina_id;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, ip)
  VALUES (v_usuario, 'acesso_pc_aberto', 'maquinas', l.maquina_id, l.cliente_id, p_ip);
  RETURN v_usuario;
END
$$;
