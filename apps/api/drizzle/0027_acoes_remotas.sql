ALTER TYPE "public"."acao_auditoria" ADD VALUE 'acao_remota_pedida';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'acoes_remotas_ligadas';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'acoes_remotas_desligadas';--> statement-breakpoint
ALTER TYPE "public"."tipo_evento_maquina" ADD VALUE 'acao_remota_pedida';--> statement-breakpoint
ALTER TYPE "public"."tipo_evento_maquina" ADD VALUE 'acao_remota_concluida';--> statement-breakpoint
CREATE TABLE "acoes_remotas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"maquina_id" uuid NOT NULL,
	"acao" text NOT NULL,
	"prazo_segundos" integer,
	"pedida_por_id" uuid NOT NULL,
	"pedida_em" timestamp with time zone DEFAULT now() NOT NULL,
	"expira_em" timestamp with time zone NOT NULL,
	"entregue_em" timestamp with time zone,
	"concluida_em" timestamp with time zone,
	"resultado" text,
	"codigo_resultado" text,
	"numeros" jsonb,
	CONSTRAINT "acoes_remotas_prazo" CHECK ("acoes_remotas"."prazo_segundos" is null or "acoes_remotas"."prazo_segundos" between 60 and 1800),
	CONSTRAINT "acoes_remotas_fechamento" CHECK (("acoes_remotas"."concluida_em" is null) = ("acoes_remotas"."resultado" is null))
);
--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "acoes_remotas_ativas" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "acoes_remotas" ADD CONSTRAINT "acoes_remotas_pedida_por_id_usuarios_id_fk" FOREIGN KEY ("pedida_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acoes_remotas" ADD CONSTRAINT "acoes_remotas_maquina_fk" FOREIGN KEY ("maquina_id","cliente_id") REFERENCES "public"."maquinas"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "acoes_remotas_maquina_idx" ON "acoes_remotas" USING btree ("maquina_id","pedida_em");

-- ==========================================================================================
-- Stage 5, step 8: remote actions (docs/etapa-5.md "Passo 8"; decisions of the David, 2026-10-26).
-- The team asks for an action of a FIXED catalog on an online machine; the agent (outbound connection only) picks it up once and
-- reports how it ended. Nothing in this file lets a text become a command: the columns only hold the code of the action.
--  - The application role cannot write `acoes_remotas`; only the functions below do, and every one repeats the rules.
--  - The feature is born OFF in each customer (`clientes.acoes_remotas_ativas`), and only a function turns it on.
--  - Every request goes to the machine history (insert only) and to the audit.
-- ==========================================================================================

ALTER TABLE acoes_remotas ADD CONSTRAINT acoes_remotas_acao_valida CHECK (acao IN
  ('impressora_reiniciar', 'impressora_limpar_fila', 'rede_limpar_dns', 'rede_renovar_ip', 'limpar_temporarios', 'reiniciar'));
ALTER TABLE acoes_remotas ADD CONSTRAINT acoes_remotas_resultado_valido CHECK (resultado IS NULL OR resultado IN ('concluida', 'falhou', 'recusada'));
ALTER TABLE acoes_remotas ADD CONSTRAINT acoes_remotas_codigo_valido CHECK (codigo_resultado IS NULL OR codigo_resultado ~ '^[a-z_]{1,30}$');

ALTER TABLE acoes_remotas ENABLE ROW LEVEL SECURITY;
CREATE POLICY acoes_remotas_ler ON acoes_remotas FOR SELECT
  USING (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));
GRANT SELECT (id, cliente_id, maquina_id, acao, prazo_segundos, pedida_por_id, pedida_em, expira_em, entregue_em, concluida_em,
  resultado, codigo_resultado, numeros) ON acoes_remotas TO glpi_app;

-- ---------- The switch of the customer cannot be changed by anyone but the function ----------
CREATE FUNCTION clientes_proteger_acoes_remotas() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF app_eh_dono('clientes') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.acoes_remotas_ativas THEN
      RAISE EXCEPTION 'cliente_campo_somente_leitura' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.acoes_remotas_ativas IS DISTINCT FROM OLD.acoes_remotas_ativas THEN
    RAISE EXCEPTION 'cliente_campo_somente_leitura' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER clientes_acoes_remotas_protegidas BEFORE INSERT OR UPDATE ON clientes
  FOR EACH ROW EXECUTE FUNCTION clientes_proteger_acoes_remotas();

-- ---------- The team turns the feature on or off for a customer ----------
CREATE FUNCTION cliente_acoes_remotas_definir(p_cliente uuid, p_ativas boolean) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  c clientes;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('cadastrar_clientes') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM clientes WHERE id = p_cliente AND id IN (SELECT app_clientes_visiveis()) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF c.acoes_remotas_ativas = p_ativas THEN
    RETURN false;
  END IF;
  UPDATE clientes SET acoes_remotas_ativas = p_ativas WHERE id = c.id;
  IF NOT p_ativas THEN
    -- What was not handed to an agent yet stops being valid at once.
    UPDATE acoes_remotas SET expira_em = now() WHERE cliente_id = c.id AND entregue_em IS NULL AND concluida_em IS NULL AND expira_em > now();
  END IF;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), (CASE WHEN p_ativas THEN 'acoes_remotas_ligadas' ELSE 'acoes_remotas_desligadas' END)::acao_auditoria, 'clientes', c.id, c.id);
  RETURN true;
END
$$;

-- ---------- The team asks for an action ----------
-- Refusals (the message is the code the API turns into a sentence): sem_permissao, acoes_desligadas, maquina_indisponivel,
-- maquina_offline, acao_em_andamento, muitas_acoes, acao_invalida.
CREATE FUNCTION acao_remota_pedir(p_maquina uuid, p_acao text, p_prazo integer) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  m maquinas;
  c clientes;
  v_id uuid;
  v_prazo integer;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('executar_acoes_remotas') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM maquinas WHERE id = p_maquina AND cliente_id IN (SELECT app_clientes_visiveis()) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_acao NOT IN ('impressora_reiniciar', 'impressora_limpar_fila', 'rede_limpar_dns', 'rede_renovar_ip', 'limpar_temporarios', 'reiniciar') THEN
    RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
  END IF;
  IF p_acao = 'reiniciar' THEN
    v_prazo := coalesce(p_prazo, 300);
    IF v_prazo NOT BETWEEN 60 AND 1800 THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
  END IF;
  SELECT * INTO c FROM clientes WHERE id = m.cliente_id;
  IF NOT c.acoes_remotas_ativas THEN
    RAISE EXCEPTION 'acoes_desligadas';
  END IF;
  IF NOT m.ativo OR m.pendente_aprovacao THEN
    RAISE EXCEPTION 'maquina_indisponivel';
  END IF;
  IF m.status_agente <> 'com_agente' OR m.ultimo_contato_em IS NULL OR m.ultimo_contato_em < now() - interval '15 minutes'
     OR NOT EXISTS (SELECT 1 FROM agentes WHERE maquina_id = m.id AND revogado_em IS NULL) THEN
    RAISE EXCEPTION 'maquina_offline';
  END IF;
  IF EXISTS (SELECT 1 FROM acoes_remotas WHERE maquina_id = m.id AND concluida_em IS NULL AND pedida_em > now() - interval '15 minutes'
             AND (entregue_em IS NOT NULL OR expira_em > now())) THEN
    RAISE EXCEPTION 'acao_em_andamento';
  END IF;
  IF (SELECT count(*) FROM acoes_remotas WHERE maquina_id = m.id AND pedida_em > now() - interval '1 hour') >= 20 THEN
    RAISE EXCEPTION 'muitas_acoes';
  END IF;
  INSERT INTO acoes_remotas (cliente_id, maquina_id, acao, prazo_segundos, pedida_por_id, expira_em)
  VALUES (m.cliente_id, m.id, p_acao, v_prazo, app_usuario_id(), now() + interval '10 minutes') RETURNING id INTO v_id;
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
  VALUES (m.id, m.cliente_id, app_usuario_id(), 'acao_remota_pedida', jsonb_build_object('acao', p_acao, 'id', v_id));
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'acao_remota_pedida', 'maquinas', m.id, m.cliente_id);
  RETURN v_id;
END
$$;

-- ---------- The agent asks for work (and receives at most ONE action, once) ----------
-- NULL = the agent is not authorized (the API answers 401). `ativas` false = the customer has the feature off.
CREATE FUNCTION agente_acoes_pendentes(p_token_hash text, p_impressao text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
  v acoes_remotas;
BEGIN
  IF a.id IS NULL THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM clientes WHERE id = a.cliente_id AND acoes_remotas_ativas) THEN
    RETURN jsonb_build_object('ativas', false, 'acoes', '[]'::jsonb);
  END IF;
  SELECT * INTO v FROM acoes_remotas
  WHERE maquina_id = a.maquina_id AND entregue_em IS NULL AND concluida_em IS NULL AND expira_em > now()
  ORDER BY pedida_em LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ativas', true, 'acoes', '[]'::jsonb);
  END IF;
  UPDATE acoes_remotas SET entregue_em = now() WHERE id = v.id;
  RETURN jsonb_build_object('ativas', true, 'acoes',
    jsonb_build_array(jsonb_build_object('id', v.id, 'acao', v.acao, 'prazoSegundos', v.prazo_segundos)));
END
$$;

-- ---------- The agent says how it ended ----------
-- 'nao_autorizado', 'nao_encontrada' (not of this machine, or never handed over), 'repetida' (already closed) or 'ok'.
CREATE FUNCTION agente_acao_resultado(
  p_token_hash text, p_impressao text, p_id uuid, p_resultado text, p_codigo text, p_numeros jsonb
) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
  v acoes_remotas;
BEGIN
  IF a.id IS NULL THEN
    RETURN 'nao_autorizado';
  END IF;
  SELECT * INTO v FROM acoes_remotas WHERE id = p_id AND maquina_id = a.maquina_id AND entregue_em IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'nao_encontrada';
  END IF;
  IF v.concluida_em IS NOT NULL THEN
    RETURN 'repetida';
  END IF;
  IF p_resultado NOT IN ('concluida', 'falhou', 'recusada') OR p_codigo !~ '^[a-z_]{1,30}$'
     OR (p_numeros IS NOT NULL AND jsonb_typeof(p_numeros) <> 'object') THEN
    RAISE EXCEPTION 'resultado_invalido' USING ERRCODE = '22023';
  END IF;
  UPDATE acoes_remotas SET concluida_em = now(), resultado = p_resultado, codigo_resultado = p_codigo, numeros = p_numeros WHERE id = v.id;
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
  VALUES (v.maquina_id, v.cliente_id, NULL, 'acao_remota_concluida',
    jsonb_build_object('acao', v.acao, 'id', v.id, 'resultado', p_resultado, 'codigo', p_codigo, 'numeros', coalesce(p_numeros, '{}'::jsonb)));
  RETURN 'ok';
END
$$;

REVOKE ALL ON FUNCTION cliente_acoes_remotas_definir(uuid, boolean), acao_remota_pedir(uuid, text, integer),
  agente_acoes_pendentes(text, text), agente_acao_resultado(text, text, uuid, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cliente_acoes_remotas_definir(uuid, boolean), acao_remota_pedir(uuid, text, integer),
  agente_acoes_pendentes(text, text), agente_acao_resultado(text, text, uuid, text, text, jsonb) TO glpi_app;
