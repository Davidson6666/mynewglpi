ALTER TYPE "public"."acao_auditoria" ADD VALUE 'acesso_pc_aberto';--> statement-breakpoint
CREATE TABLE "links_pc" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"maquina_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"expira_em" timestamp with time zone NOT NULL,
	"usado_em" timestamp with time zone,
	CONSTRAINT "links_pc_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "usuarios" ADD COLUMN "maquina_id" uuid;--> statement-breakpoint
ALTER TABLE "links_pc" ADD CONSTRAINT "links_pc_maquina_id_maquinas_id_fk" FOREIGN KEY ("maquina_id") REFERENCES "public"."maquinas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "links_pc_maquina_idx" ON "links_pc" USING btree ("maquina_id","criado_em");--> statement-breakpoint
ALTER TABLE "usuarios" ADD CONSTRAINT "usuarios_maquina_id_maquinas_id_fk" FOREIGN KEY ("maquina_id") REFERENCES "public"."maquinas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "usuarios_maquina_unica" ON "usuarios" USING btree ("maquina_id") WHERE "usuarios"."maquina_id" is not null;--> statement-breakpoint
ALTER TABLE "usuarios" ADD CONSTRAINT "usuarios_maquina_so_cliente" CHECK ("usuarios"."maquina_id" is null or "usuarios"."tipo" = 'cliente');
--> statement-breakpoint
-- ==========================================================================================
-- The portal of a COMPUTER (docs/acesso-pelo-pc.md; David, 2026-10-28): a person at the computer opens a ticket without an account or a
-- password. The computer is a technical customer user (usuarios.maquina_id): no password, no login, tied to ONE machine and ONE unit.
-- The agent proves "I am this computer" with the identity it already has; the server answers with a link that works once, for a few
-- minutes; the first use swaps it for a short session. Everything else (who sees which ticket, the isolation between customers) is the
-- rule that already exists for a customer user, plus the two restrictions below.
-- ==========================================================================================

-- Which machine the current user speaks for (NULL for any person). SECURITY DEFINER: the policies below call it.
CREATE FUNCTION app_maquina_do_usuario() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$ SELECT maquina_id FROM usuarios WHERE id = app_usuario_id() AND ativo $$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_maquina_do_usuario() TO glpi_app;
--> statement-breakpoint

-- Restriction 1: a computer sees ONLY ITS OWN machine (a person of the customer sees the machines of their units).
DROP POLICY maquinas_ler ON maquinas;
--> statement-breakpoint
CREATE POLICY maquinas_ler ON maquinas FOR SELECT
  USING (
    (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()))
    OR (
      app_usuario_tipo() = 'cliente'
      AND NOT pendente_aprovacao
      AND app_tem_permissao('ver_maquinas')
      AND unidade_id IN (SELECT app_unidades_visiveis())
      AND (app_maquina_do_usuario() IS NULL OR id = app_maquina_do_usuario())
    )
  );
--> statement-breakpoint

-- Restriction 2: a ticket opened by a computer is ALWAYS about that computer.
DROP POLICY chamados_cliente_abrir ON chamados;
--> statement-breakpoint
CREATE POLICY chamados_cliente_abrir ON chamados FOR INSERT
  WITH CHECK (
    app_eh_cliente()
    AND app_tem_permissao('abrir_chamados')
    AND solicitante_id = app_usuario_id()
    AND cliente_id IN (SELECT app_clientes_visiveis())
    AND unidade_id IN (SELECT app_unidades_visiveis())
    AND (maquina_id IS NULL OR maquina_id IN (SELECT id FROM maquinas))
    AND (app_maquina_do_usuario() IS NULL OR maquina_id = app_maquina_do_usuario())
    AND (chamado_origem_id IS NULL OR app_chamado_id_visivel_cliente(chamado_origem_id))
  );
--> statement-breakpoint

-- The table of one-time links: nobody but the functions below reads or writes it.
ALTER TABLE links_pc ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON links_pc FROM PUBLIC, glpi_app;
--> statement-breakpoint

-- The agent asks for the link that opens the portal of ITS machine. The token (made by the API) arrives only as a hash. Returns NULL for an
-- unknown, revoked or cloned agent (the API answers 401). Refuses a machine that is not active, or is still waiting for approval, and more
-- than 20 links in an hour. Creates (or refreshes) the technical user of the machine: name, customer and the ONE unit of the machine.
CREATE FUNCTION agente_gerar_link_pc(p_token_hash text, p_impressao text, p_link_hash text, p_minutos integer) RETURNS timestamptz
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
  IF (SELECT count(*) FROM links_pc WHERE maquina_id = m.id AND criado_em > now() - interval '1 hour') >= 20 THEN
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
REVOKE ALL ON FUNCTION agente_gerar_link_pc(text, text, text, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION agente_gerar_link_pc(text, text, text, integer) TO glpi_app;
--> statement-breakpoint

-- The first use of the link: it is consumed (single use, atomic) and the technical user of the machine is returned so the API can open the
-- session. NULL for an unknown, expired or used link, or when the user is not active. The use goes to the audit.
CREATE FUNCTION pc_consumir_link(p_link_hash text, p_ip inet) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  l links_pc;
  v_usuario uuid;
BEGIN
  UPDATE links_pc SET usado_em = now()
  WHERE token_hash = p_link_hash AND usado_em IS NULL AND expira_em > now()
  RETURNING * INTO l;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT id INTO v_usuario FROM usuarios WHERE maquina_id = l.maquina_id AND ativo;
  IF v_usuario IS NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, ip)
  VALUES (v_usuario, 'acesso_pc_aberto', 'maquinas', l.maquina_id, l.cliente_id, p_ip);
  RETURN v_usuario;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pc_consumir_link(text, inet) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pc_consumir_link(text, inet) TO glpi_app;
--> statement-breakpoint

-- When the machine stops being valid (deactivated, or its agent is revoked: clone, removal) the technical user is switched off and its
-- sessions end at once. A new link, asked by a valid agent, switches it on again. A change of unit or name follows the machine.
CREATE FUNCTION pc_desligar(p_maquina uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE usuarios SET ativo = false WHERE maquina_id = p_maquina AND ativo;
  UPDATE sessoes_login SET revogada_em = now()
    WHERE revogada_em IS NULL AND usuario_id IN (SELECT id FROM usuarios WHERE maquina_id = p_maquina);
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pc_desligar(uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION pc_acompanhar_maquina() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT NEW.ativo THEN
    PERFORM pc_desligar(NEW.id);
  ELSIF NEW.unidade_id IS DISTINCT FROM OLD.unidade_id OR NEW.nome IS DISTINCT FROM OLD.nome THEN
    UPDATE usuarios SET nome = NEW.nome WHERE maquina_id = NEW.id;
    DELETE FROM usuario_cliente_unidades ucu USING usuarios u
      WHERE u.maquina_id = NEW.id AND ucu.usuario_id = u.id AND ucu.unidade_id <> NEW.unidade_id;
    INSERT INTO usuario_cliente_unidades (usuario_id, cliente_id, unidade_id)
      SELECT u.id, NEW.cliente_id, NEW.unidade_id FROM usuarios u WHERE u.maquina_id = NEW.id
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION pc_acompanhar_agente() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.revogado_em IS NOT NULL THEN
    PERFORM pc_desligar(NEW.maquina_id);
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER pc_acompanhar_maquina AFTER UPDATE OF ativo, unidade_id, nome ON maquinas
  FOR EACH ROW EXECUTE FUNCTION pc_acompanhar_maquina();
--> statement-breakpoint
CREATE TRIGGER pc_acompanhar_agente AFTER UPDATE OF revogado_em ON agentes
  FOR EACH ROW EXECUTE FUNCTION pc_acompanhar_agente();
--> statement-breakpoint
-- The customer manager deactivates a COLLEAGUE, never the technical user of a computer (same function as 0014 plus one condition). A
-- computer is switched off by the machine becoming invalid or by the team (docs/acesso-pelo-pc.md), not by a customer's manager.
CREATE OR REPLACE FUNCTION gestor_desativar_usuario(p_usuario uuid, p_ip inet) RETURNS boolean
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
    AND u.maquina_id IS NULL
    AND NOT uc.e_gestor_do_cliente
    AND uc.cliente_id IN (SELECT app_clientes_gestor())
    AND app_tem_permissao('gerenciar_equipe_cliente')
    AND NOT EXISTS (
      SELECT 1 FROM usuario_cliente outro
      WHERE outro.usuario_id = p_usuario
        AND outro.cliente_id NOT IN (SELECT app_clientes_gestor())
    )
    AND NOT EXISTS (
      SELECT 1 FROM usuario_cliente outro
      WHERE outro.usuario_id = p_usuario AND outro.e_gestor_do_cliente
    )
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
