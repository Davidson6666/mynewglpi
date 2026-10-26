ALTER TYPE "public"."acao_auditoria" ADD VALUE 'implantacao_codigo_gerado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'implantacao_codigo_revogado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'implantacao_maquina_registrada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'maquina_aprovada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'maquina_recusada';--> statement-breakpoint
ALTER TYPE "public"."tipo_evento_maquina" ADD VALUE 'maquina_aprovada';--> statement-breakpoint
ALTER TYPE "public"."tipo_evento_maquina" ADD VALUE 'maquina_recusada';--> statement-breakpoint
CREATE TABLE "codigos_implantacao" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"codigo_hash" text NOT NULL,
	"gerado_por_id" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"expira_em" timestamp with time zone NOT NULL,
	"limite" integer NOT NULL,
	"usadas" integer DEFAULT 0 NOT NULL,
	"revogado_em" timestamp with time zone,
	CONSTRAINT "codigos_implantacao_codigo_hash_unique" UNIQUE("codigo_hash"),
	CONSTRAINT "codigos_implantacao_hash_formato" CHECK ("codigos_implantacao"."codigo_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "codigos_implantacao_limite" CHECK ("codigos_implantacao"."limite" between 1 and 200 and "codigos_implantacao"."usadas" between 0 and "codigos_implantacao"."limite"),
	CONSTRAINT "codigos_implantacao_validade" CHECK ("codigos_implantacao"."expira_em" > "codigos_implantacao"."criado_em")
);
--> statement-breakpoint
ALTER TABLE "maquinas" ADD COLUMN "pendente_aprovacao" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "codigos_implantacao" ADD CONSTRAINT "codigos_implantacao_gerado_por_id_usuarios_id_fk" FOREIGN KEY ("gerado_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "codigos_implantacao" ADD CONSTRAINT "codigos_implantacao_unidade_fk" FOREIGN KEY ("unidade_id","cliente_id") REFERENCES "public"."unidades"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "codigos_implantacao_cliente_idx" ON "codigos_implantacao" USING btree ("cliente_id");
-- ==========================================================================================
-- Stage 5, step 7: deployment by customer code (docs/etapa-5.md, "Passo 7"; decisions of the David, 2026-10-26).
-- The team generates a SECRET code for a customer and a unit, with an expiry and a limit of machines. The installer sends the code,
-- the name of the computer and its fingerprint; the machine is created in that customer and unit, WAITING for the team to approve it.
--  - A pending machine is invisible to customers (the read policy below), whatever the route: the portal inherits it from the policy.
--  - Only the functions of the owner change `pendente_aprovacao` (the trigger refuses everybody else, even a team user).
--  - The code is kept only as a hash, can be revoked, and every use goes to the audit. A wrong code counts in the same limit per
--    address as the installation codes (5 in 15 minutes).
--  - The same computer (same fingerprint) installed again in the same customer reuses its machine instead of creating another.
-- ==========================================================================================

-- ---------- Row level security ----------
ALTER TABLE codigos_implantacao ENABLE ROW LEVEL SECURITY;
CREATE POLICY codigos_implantacao_ler ON codigos_implantacao FOR SELECT
  USING (app_eh_equipe() AND app_tem_permissao('cadastrar_maquinas') AND cliente_id IN (SELECT app_clientes_visiveis()));
GRANT SELECT (id, cliente_id, unidade_id, gerado_por_id, criado_em, expira_em, limite, usadas, revogado_em)
  ON codigos_implantacao TO glpi_app;

-- ---------- A customer never sees a pending machine ----------
DROP POLICY maquinas_ler ON maquinas;
CREATE POLICY maquinas_ler ON maquinas FOR SELECT
  USING (
    (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()))
    OR (
      app_usuario_tipo() = 'cliente'
      AND NOT pendente_aprovacao
      AND app_tem_permissao('ver_maquinas')
      AND unidade_id IN (SELECT app_unidades_visiveis())
    )
  );

-- ---------- The application cannot write the new column ----------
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
      NEW.pendente_aprovacao)
     IS DISTINCT FROM (OLD.status_agente, OLD.ultimo_contato_em, OLD.campos_coletados, OLD.serial_coletado,
      OLD.serial_confirmado_digitado, OLD.serial_confirmado_coletado, OLD.serial_confirmado_em, OLD.serial_confirmado_por_id,
      OLD.pendente_aprovacao) THEN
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

-- ---------- The team generates a deployment code ----------
-- A unit of the customer, or (when none is given) the first active one by name; a customer with no unit gets a unit "Principal".
CREATE FUNCTION implantacao_gerar_codigo(p_cliente uuid, p_unidade uuid, p_codigo_hash text, p_dias integer, p_limite integer)
RETURNS TABLE (o_expira_em timestamptz, o_unidade_nome text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_un unidades;
  v_expira timestamptz;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('cadastrar_maquinas') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM clientes WHERE id = p_cliente AND ativo AND id IN (SELECT app_clientes_visiveis())) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_dias NOT BETWEEN 1 AND 30 OR p_limite NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'implantacao_dados_invalidos' USING ERRCODE = '22023';
  END IF;
  IF p_unidade IS NULL THEN
    SELECT * INTO v_un FROM unidades WHERE cliente_id = p_cliente AND ativo ORDER BY nome, id LIMIT 1;
    IF NOT FOUND THEN
      INSERT INTO unidades (cliente_id, nome) VALUES (p_cliente, 'Principal') RETURNING * INTO v_un;
      INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
      VALUES (app_usuario_id(), 'unidade_criada', 'unidades', v_un.id, p_cliente);
    END IF;
  ELSE
    SELECT * INTO v_un FROM unidades WHERE id = p_unidade AND cliente_id = p_cliente AND ativo;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'unidade_inexistente' USING ERRCODE = '22023';
    END IF;
  END IF;
  v_expira := now() + make_interval(days => p_dias);
  INSERT INTO codigos_implantacao (cliente_id, unidade_id, codigo_hash, gerado_por_id, expira_em, limite)
  VALUES (p_cliente, v_un.id, p_codigo_hash, app_usuario_id(), v_expira, p_limite);
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'implantacao_codigo_gerado', 'clientes', p_cliente, p_cliente);
  RETURN QUERY SELECT v_expira, v_un.nome;
END
$$;

CREATE FUNCTION implantacao_revogar_codigo(p_id uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  c codigos_implantacao;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('cadastrar_maquinas') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM codigos_implantacao
  WHERE id = p_id AND cliente_id IN (SELECT app_clientes_visiveis()) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF c.revogado_em IS NOT NULL THEN
    RETURN false;
  END IF;
  UPDATE codigos_implantacao SET revogado_em = now() WHERE id = c.id;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'implantacao_codigo_revogado', 'clientes', c.cliente_id, c.cliente_id);
  RETURN true;
END
$$;

-- ---------- The installer: code + name + fingerprint -> the machine exists, waiting ----------
-- Returns 'pendente' (a new machine, or an old one that was never approved), 'aprovada' (the same computer installed again and
-- already approved), 'invalido' (unknown, expired or revoked code: the same answer for all), 'limite' (the code is valid but its
-- machines are used up) or 'bloqueado' (too many wrong codes from this address).
CREATE FUNCTION agente_implantar(
  p_codigo_hash text, p_nome text, p_token_hash text, p_impressao text, p_versao text, p_ip inet
) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  c codigos_implantacao;
  v_m maquinas;
  v_antigo agentes;
  v_nome text;
BEGIN
  DELETE FROM tentativas_registro WHERE ocorrida_em < now() - interval '1 day';
  IF (SELECT count(*) FROM tentativas_registro
      WHERE ip = p_ip AND ocorrida_em > now() - interval '15 minutes') >= 5 THEN
    RETURN 'bloqueado';
  END IF;

  SELECT ci.* INTO c
  FROM codigos_implantacao ci
  JOIN clientes cl ON cl.id = ci.cliente_id AND cl.ativo
  JOIN unidades un ON un.id = ci.unidade_id AND un.ativo
  WHERE ci.codigo_hash = p_codigo_hash AND ci.revogado_em IS NULL AND ci.expira_em > now()
  FOR UPDATE OF ci;
  IF NOT FOUND THEN
    INSERT INTO tentativas_registro (ip) VALUES (p_ip);
    RETURN 'invalido';
  END IF;

  -- The same computer (same fingerprint) already registered in this customer: reuse its machine.
  SELECT m.* INTO v_m
  FROM agentes a JOIN maquinas m ON m.id = a.maquina_id
  WHERE a.cliente_id = c.cliente_id AND a.impressao_hash = p_impressao AND m.ativo
  ORDER BY a.registrado_em DESC LIMIT 1;

  IF FOUND THEN
    SELECT * INTO v_antigo FROM agentes WHERE maquina_id = v_m.id AND revogado_em IS NULL;
    IF FOUND THEN
      UPDATE agentes SET revogado_em = now(), motivo_revogacao = 'substituido' WHERE id = v_antigo.id;
      INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
      VALUES (v_m.id, v_m.cliente_id, NULL, 'revogacao_agente', jsonb_build_object('motivo', 'substituido'));
    END IF;
  ELSE
    IF c.usadas >= c.limite THEN
      RETURN 'limite';
    END IF;
    v_nome := left(btrim(regexp_replace(coalesce(p_nome, ''), '[[:cntrl:]]', '', 'g')), 120);
    IF v_nome = '' THEN
      v_nome := 'Computador sem nome';
    END IF;
    INSERT INTO maquinas (cliente_id, unidade_id, nome, pendente_aprovacao)
    VALUES (c.cliente_id, c.unidade_id, v_nome, true) RETURNING * INTO v_m;
    UPDATE codigos_implantacao SET usadas = usadas + 1 WHERE id = c.id;
  END IF;

  INSERT INTO agentes (maquina_id, cliente_id, token_hash, impressao_hash, versao)
  VALUES (v_m.id, v_m.cliente_id, p_token_hash, p_impressao, p_versao);
  UPDATE maquinas SET status_agente = 'com_agente', ultimo_contato_em = now() WHERE id = v_m.id;
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
  VALUES (v_m.id, v_m.cliente_id, NULL, 'instalacao_agente', jsonb_build_object('versao', p_versao));
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, ip)
  VALUES (NULL, 'implantacao_maquina_registrada', 'maquinas', v_m.id, v_m.cliente_id, p_ip);
  RETURN CASE WHEN v_m.pendente_aprovacao THEN 'pendente' ELSE 'aprovada' END;
END
$$;

-- ---------- The team approves or refuses a pending machine ----------
CREATE FUNCTION maquina_aprovar(p_maquina uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  m maquinas;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('cadastrar_maquinas') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM maquinas WHERE id = p_maquina AND cliente_id IN (SELECT app_clientes_visiveis()) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF NOT m.pendente_aprovacao OR NOT m.ativo THEN
    RETURN false;
  END IF;
  UPDATE maquinas SET pendente_aprovacao = false WHERE id = m.id;
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo)
  VALUES (m.id, m.cliente_id, app_usuario_id(), 'maquina_aprovada');
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'maquina_aprovada', 'maquinas', m.id, m.cliente_id);
  RETURN true;
END
$$;

-- A refused machine is deactivated (nothing is deleted) and its agent is revoked; it stays marked as pending, so a customer
-- never sees it even in the list of deactivated machines.
CREATE FUNCTION maquina_recusar(p_maquina uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  m maquinas;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('cadastrar_maquinas') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM maquinas WHERE id = p_maquina AND cliente_id IN (SELECT app_clientes_visiveis()) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF NOT m.pendente_aprovacao OR NOT m.ativo THEN
    RETURN false;
  END IF;
  UPDATE agentes SET revogado_em = now(), motivo_revogacao = 'equipe', revogado_por_id = app_usuario_id()
  WHERE maquina_id = m.id AND revogado_em IS NULL;
  UPDATE maquinas SET ativo = false, status_agente = 'sem_agente' WHERE id = m.id;
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo)
  VALUES (m.id, m.cliente_id, app_usuario_id(), 'maquina_recusada');
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'maquina_recusada', 'maquinas', m.id, m.cliente_id);
  RETURN true;
END
$$;

-- ---------- Who can call what ----------
REVOKE ALL ON FUNCTION implantacao_gerar_codigo(uuid, uuid, text, integer, integer), implantacao_revogar_codigo(uuid),
  agente_implantar(text, text, text, text, text, inet), maquina_aprovar(uuid), maquina_recusar(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION implantacao_gerar_codigo(uuid, uuid, text, integer, integer), implantacao_revogar_codigo(uuid),
  agente_implantar(text, text, text, text, text, inet), maquina_aprovar(uuid), maquina_recusar(uuid) TO glpi_app;
