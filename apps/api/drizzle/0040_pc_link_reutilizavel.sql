ALTER TABLE "links_pc" ADD COLUMN "dispositivo_hash" text;
--> statement-breakpoint
-- The shortcut of a computer holds a link that the agent RENEWS every few minutes (docs/acesso-pelo-pc.md). So a link may be used again by
-- the SAME browser while it lives (a second click on the shortcut), and by no other; and the old ones must not pile up.

-- Same function as 0038, with two changes: 30 links an hour (a renewal every 4 minutes uses 15), and the expired ones of this computer
-- are deleted every time a new one is made, so the table never holds more than a few rows per computer.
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

-- The first use ties the link to the browser (the hash of its device cookie); the same browser may use it again until it expires; any other
-- browser gets NULL, the same answer as for an unknown link. Every use goes to the audit.
DROP FUNCTION pc_consumir_link(text, inet);
--> statement-breakpoint
CREATE FUNCTION pc_consumir_link(p_link_hash text, p_ip inet, p_dispositivo text) RETURNS uuid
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
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, ip)
  VALUES (v_usuario, 'acesso_pc_aberto', 'maquinas', l.maquina_id, l.cliente_id, p_ip);
  RETURN v_usuario;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pc_consumir_link(text, inet, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pc_consumir_link(text, inet, text) TO glpi_app;
