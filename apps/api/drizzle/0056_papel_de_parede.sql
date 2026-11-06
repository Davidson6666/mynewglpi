-- ==========================================================================================
-- The wallpaper of the logged-in user (David, 2026-11-06; docs/superpowers/specs/2026-11-06-papel-de-parede-design.md).
--  - papeis_de_parede: the pictures, kept PER CUSTOMER (a picture of one customer is never used on a machine of another). The application
--    role cannot write the table (papel_de_parede_guardar does, for the team, inside the portfolio) and cannot read the content column.
--  - Two actions of the fixed catalog: papel_de_parede_aplicar (carries the picture and one of five styles) and papel_de_parede_ler
--    (reads the type and the file name of the current wallpaper; the list of texts goes in `detalhes`, as in the update search).
--  - The agent gets the picture only through agente_acao_imagem: an action of ITS OWN machine, handed to it and still open.
-- Only the Cybertec database function can say "this picture is of this customer": the machine row and the picture row are joined here.
-- ==========================================================================================

ALTER TYPE "public"."acao_auditoria" ADD VALUE 'papel_de_parede_enviado';--> statement-breakpoint

CREATE TABLE "papeis_de_parede" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"sha256" text NOT NULL,
	"tipo" text NOT NULL,
	"tamanho" integer NOT NULL,
	"conteudo" bytea NOT NULL,
	"criado_por_id" uuid,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "papeis_de_parede_id_cliente_unico" UNIQUE("id","cliente_id"),
	CONSTRAINT "papeis_de_parede_imagem_unica" UNIQUE("cliente_id","sha256"),
	CONSTRAINT "papeis_de_parede_sha256" CHECK ("papeis_de_parede"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "papeis_de_parede_tipo" CHECK ("papeis_de_parede"."tipo" in ('image/jpeg', 'image/png')),
	CONSTRAINT "papeis_de_parede_tamanho" CHECK ("papeis_de_parede"."tamanho" between 1 and 5242880 and octet_length("papeis_de_parede"."conteudo") = "papeis_de_parede"."tamanho")
);
--> statement-breakpoint
ALTER TABLE "papeis_de_parede" ADD CONSTRAINT "papeis_de_parede_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "papeis_de_parede" ADD CONSTRAINT "papeis_de_parede_criado_por_id_usuarios_id_fk" FOREIGN KEY ("criado_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

ALTER TABLE papeis_de_parede ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY papeis_de_parede_ler ON papeis_de_parede FOR SELECT
  USING (app_eh_equipe() AND app_tem_permissao('ver_maquinas') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
-- Everything but the content: the picture itself is only read by the function that hands it to the agent.
GRANT SELECT (id, cliente_id, sha256, tipo, tamanho, criado_por_id, criado_em) ON papeis_de_parede TO glpi_app;--> statement-breakpoint

ALTER TABLE "acoes_remotas" ADD COLUMN "imagem_id" uuid;--> statement-breakpoint
ALTER TABLE "acoes_remotas" ADD COLUMN "estilo" text;--> statement-breakpoint
ALTER TABLE "acoes_remotas" ADD CONSTRAINT "acoes_remotas_imagem_fk" FOREIGN KEY ("imagem_id","cliente_id") REFERENCES "public"."papeis_de_parede"("id","cliente_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
GRANT SELECT (imagem_id, estilo) ON acoes_remotas TO glpi_app;--> statement-breakpoint

ALTER TABLE acoes_remotas DROP CONSTRAINT acoes_remotas_acao_valida;--> statement-breakpoint
ALTER TABLE acoes_remotas ADD CONSTRAINT acoes_remotas_acao_valida CHECK (acao IN
  ('impressora_reiniciar', 'impressora_limpar_fila', 'rede_limpar_dns', 'rede_renovar_ip', 'limpar_temporarios', 'reiniciar', 'gerar_nfo',
   'renomear_computador', 'correcao_rapida', 'correcao_profunda', 'rede_redefinir', 'windows_update_buscar', 'servico_parar',
   'servico_iniciar', 'servico_reiniciar', 'programa_desinstalar', 'medir_temperatura', 'papel_de_parede_aplicar', 'papel_de_parede_ler'));--> statement-breakpoint
ALTER TABLE acoes_remotas ADD CONSTRAINT acoes_remotas_papel CHECK (
  (acao = 'papel_de_parede_aplicar' AND imagem_id IS NOT NULL AND estilo IN ('preencher', 'ajustar', 'esticar', 'lado_a_lado', 'centralizar'))
  OR (acao <> 'papel_de_parede_aplicar' AND imagem_id IS NULL AND estilo IS NULL));--> statement-breakpoint
ALTER TABLE acoes_remotas DROP CONSTRAINT acoes_remotas_detalhes;--> statement-breakpoint
ALTER TABLE acoes_remotas ADD CONSTRAINT acoes_remotas_detalhes CHECK (acao_detalhes_validos(detalhes) AND (detalhes IS NULL OR acao IN ('windows_update_buscar', 'papel_de_parede_ler')));--> statement-breakpoint

-- ---------- Keeping a picture ----------
-- Only the team with the permission to ask for actions, in a customer of the portfolio. The sum is checked against the content here (not
-- trusted from the caller), and the same picture of the same customer is kept once.
CREATE FUNCTION papel_de_parede_guardar(p_cliente uuid, p_sha256 text, p_tipo text, p_conteudo bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF NOT (app_eh_equipe() AND app_tem_permissao('executar_acoes_remotas')) OR p_cliente NOT IN (SELECT app_clientes_visiveis()) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_conteudo IS NULL OR octet_length(p_conteudo) NOT BETWEEN 1 AND 5242880 OR p_tipo NOT IN ('image/jpeg', 'image/png')
     OR p_sha256 !~ '^[0-9a-f]{64}$' OR encode(sha256(p_conteudo), 'hex') <> p_sha256 THEN
    RAISE EXCEPTION 'papel_invalido' USING ERRCODE = '22023';
  END IF;
  INSERT INTO papeis_de_parede (cliente_id, sha256, tipo, tamanho, conteudo, criado_por_id)
  VALUES (p_cliente, p_sha256, p_tipo, octet_length(p_conteudo), p_conteudo, app_usuario_id())
  ON CONFLICT (cliente_id, sha256) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM papeis_de_parede WHERE cliente_id = p_cliente AND sha256 = p_sha256;
    RETURN v_id;
  END IF;
  -- The audit never carries the picture.
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'papel_de_parede_enviado', 'papeis_de_parede', v_id, p_cliente);
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION papel_de_parede_guardar(uuid, text, text, bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION papel_de_parede_guardar(uuid, text, text, bytea) TO glpi_app;--> statement-breakpoint

-- ---------- Asking for an action (the function of 0055 with the picture and the style) ----------
DROP FUNCTION acao_remota_pedir(uuid, text, integer, text, boolean, boolean, text);--> statement-breakpoint
CREATE FUNCTION acao_remota_pedir(
  p_maquina uuid, p_acao text, p_prazo integer,
  p_nome_novo text DEFAULT NULL, p_reiniciar_depois boolean DEFAULT false, p_atualizar_nome boolean DEFAULT false,
  p_alvo text DEFAULT NULL, p_imagem uuid DEFAULT NULL, p_estilo text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  m maquinas;
  c clientes;
  v_id uuid;
  v_prazo integer;
  v_inventario jsonb;
  v_alvo text := nullif(btrim(p_alvo), '');
  v_com_alvo boolean := p_acao IN ('servico_parar', 'servico_iniciar', 'servico_reiniciar', 'programa_desinstalar');
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('executar_acoes_remotas') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM maquinas WHERE id = p_maquina AND cliente_id IN (SELECT app_clientes_visiveis()) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_acao NOT IN ('impressora_reiniciar', 'impressora_limpar_fila', 'rede_limpar_dns', 'rede_renovar_ip', 'limpar_temporarios', 'reiniciar', 'gerar_nfo',
                    'renomear_computador', 'correcao_rapida', 'correcao_profunda', 'rede_redefinir', 'windows_update_buscar',
                    'servico_parar', 'servico_iniciar', 'servico_reiniciar', 'programa_desinstalar', 'medir_temperatura',
                    'papel_de_parede_aplicar', 'papel_de_parede_ler') THEN
    RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
  END IF;
  IF p_acao = 'reiniciar' THEN
    v_prazo := coalesce(p_prazo, 300);
    IF v_prazo <> 0 AND v_prazo NOT BETWEEN 60 AND 1800 THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF p_acao = 'renomear_computador' THEN
    IF p_nome_novo IS NULL OR p_nome_novo !~ '^(?=.{1,15}$)(?!\d+$)[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?$' THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
    IF coalesce(p_reiniciar_depois, false) THEN
      v_prazo := coalesce(p_prazo, 300);
      IF v_prazo <> 0 AND v_prazo NOT BETWEEN 60 AND 1800 THEN
        RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
      END IF;
    END IF;
  ELSIF p_nome_novo IS NOT NULL OR coalesce(p_reiniciar_depois, false) OR coalesce(p_atualizar_nome, false) THEN
    RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
  END IF;
  -- The target: only the four actions that take one, and a well-formed name.
  IF v_com_alvo THEN
    IF v_alvo IS NULL THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
    IF p_acao = 'programa_desinstalar' THEN
      IF char_length(v_alvo) > 200 OR v_alvo ~ '[\u0001-\u001f\u007f-\u009f]' THEN
        RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
      END IF;
    ELSIF v_alvo !~ '^[A-Za-z0-9_.-]{1,80}$' THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
  ELSIF p_alvo IS NOT NULL THEN
    RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
  END IF;
  -- The wallpaper (2026-11-06): the image is kept for ONE customer and only the machines of that customer take it; the style is of a closed
  -- list. The other actions take neither.
  IF p_acao = 'papel_de_parede_aplicar' THEN
    IF p_imagem IS NULL OR p_estilo IS NULL OR p_estilo NOT IN ('preencher', 'ajustar', 'esticar', 'lado_a_lado', 'centralizar') THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM papeis_de_parede WHERE id = p_imagem AND cliente_id = m.cliente_id) THEN
      RAISE EXCEPTION 'imagem_de_outro_cliente';
    END IF;
  ELSIF p_imagem IS NOT NULL OR p_estilo IS NOT NULL THEN
    RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO c FROM clientes WHERE id = m.cliente_id;
  IF NOT c.acoes_remotas_ativas THEN
    RAISE EXCEPTION 'acoes_desligadas';
  END IF;
  IF NOT m.ativo OR m.pendente_aprovacao THEN
    RAISE EXCEPTION 'maquina_indisponivel';
  END IF;
  -- The legacy agent (Windows 7 / Server 2008 R2) only does inventory: it has no executor, so nothing here would ever run.
  IF EXISTS (SELECT 1 FROM agentes WHERE maquina_id = m.id AND revogado_em IS NULL AND plataforma LIKE 'windows-legado-%') THEN
    RAISE EXCEPTION 'agente_legado';
  END IF;
  IF m.status_agente <> 'com_agente' OR m.ultimo_contato_em IS NULL OR m.ultimo_contato_em < now() - interval '15 minutes'
     OR NOT EXISTS (SELECT 1 FROM agentes WHERE maquina_id = m.id AND revogado_em IS NULL) THEN
    RAISE EXCEPTION 'maquina_offline';
  END IF;
  -- The target must be in what the machine itself last reported: a service in its list of services, a program in its list of programs.
  IF v_com_alvo THEN
    SELECT s.dados INTO v_inventario FROM inventario_snapshot s
      JOIN agentes ag ON ag.id = s.agente_id AND ag.revogado_em IS NULL
      WHERE s.maquina_id = m.id ORDER BY s.recebido_em DESC, s.id DESC LIMIT 1;
    IF v_inventario IS NULL OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(coalesce(v_inventario -> (CASE WHEN p_acao = 'programa_desinstalar' THEN 'software' ELSE 'servicos' END), '[]'::jsonb)) x
      WHERE x ->> 'nome' = v_alvo
    ) THEN
      RAISE EXCEPTION 'alvo_fora_do_inventario';
    END IF;
  END IF;
  -- One action at a time per machine; a deep repair keeps the machine busy for 75 minutes, the others for 15.
  IF EXISTS (SELECT 1 FROM acoes_remotas WHERE maquina_id = m.id AND concluida_em IS NULL
             AND pedida_em > now() - (CASE WHEN acao = 'correcao_profunda' THEN interval '75 minutes' ELSE interval '15 minutes' END)
             AND (entregue_em IS NOT NULL OR expira_em > now())) THEN
    RAISE EXCEPTION 'acao_em_andamento';
  END IF;
  IF (SELECT count(*) FROM acoes_remotas WHERE maquina_id = m.id AND pedida_em > now() - interval '1 hour') >= 20 THEN
    RAISE EXCEPTION 'muitas_acoes';
  END IF;
  INSERT INTO acoes_remotas (cliente_id, maquina_id, acao, prazo_segundos, pedida_por_id, expira_em,
                             nome_novo, reiniciar_depois, atualizar_nome_sistema, alvo, imagem_id, estilo)
  VALUES (m.cliente_id, m.id, p_acao, v_prazo, app_usuario_id(), now() + interval '10 minutes',
          CASE WHEN p_acao = 'renomear_computador' THEN p_nome_novo END,
          p_acao = 'renomear_computador' AND coalesce(p_reiniciar_depois, false),
          p_acao = 'renomear_computador' AND coalesce(p_atualizar_nome, false),
          CASE WHEN v_com_alvo THEN v_alvo END,
          CASE WHEN p_acao = 'papel_de_parede_aplicar' THEN p_imagem END,
          CASE WHEN p_acao = 'papel_de_parede_aplicar' THEN p_estilo END)
  RETURNING id INTO v_id;
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
  VALUES (m.id, m.cliente_id, app_usuario_id(), 'acao_remota_pedida',
          jsonb_strip_nulls(jsonb_build_object('acao', p_acao, 'id', v_id,
            'nomeNovo', CASE WHEN p_acao = 'renomear_computador' THEN p_nome_novo END,
            'alvo', CASE WHEN v_com_alvo THEN v_alvo END,
            'imagemId', CASE WHEN p_acao = 'papel_de_parede_aplicar' THEN p_imagem END,
            'estilo', CASE WHEN p_acao = 'papel_de_parede_aplicar' THEN p_estilo END)));
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'acao_remota_pedida', 'maquinas', m.id, m.cliente_id);
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION acao_remota_pedir(uuid, text, integer, text, boolean, boolean, text, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION acao_remota_pedir(uuid, text, integer, text, boolean, boolean, text, uuid, text) TO glpi_app;--> statement-breakpoint

-- ---------- What the agent is handed (the function of 0051 with the picture fields) ----------
CREATE OR REPLACE FUNCTION agente_acoes_pendentes(p_token_hash text, p_impressao text) RETURNS jsonb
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
    jsonb_build_array(jsonb_build_object('id', v.id, 'acao', v.acao, 'prazoSegundos', v.prazo_segundos)
      || jsonb_strip_nulls(jsonb_build_object('nomeNovo', v.nome_novo, 'alvo', v.alvo,
           'reiniciarDepois', CASE WHEN v.acao = 'renomear_computador' THEN v.reiniciar_depois END,
           'agora', CASE WHEN v.prazo_segundos = 0 AND (v.acao = 'reiniciar' OR (v.acao = 'renomear_computador' AND v.reiniciar_depois)) THEN true END,
           'estilo', v.estilo,
           'imagemSha256', (SELECT p.sha256 FROM papeis_de_parede p WHERE p.id = v.imagem_id AND p.cliente_id = v.cliente_id),
           'imagemTamanho', (SELECT p.tamanho FROM papeis_de_parede p WHERE p.id = v.imagem_id AND p.cliente_id = v.cliente_id)))));
END
$$;--> statement-breakpoint

-- ---------- The result of an action (the function of 0052; the list of texts also for the wallpaper reading) ----------
CREATE OR REPLACE FUNCTION agente_acao_resultado(
  p_token_hash text, p_impressao text, p_id uuid, p_resultado text, p_codigo text, p_numeros jsonb,
  p_detalhes jsonb DEFAULT NULL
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
  -- The list of texts (2026-11-06): only the update search and the reading of the wallpaper, within the limits. Anything else is refused and
  -- the action stays open.
  IF p_detalhes IS NOT NULL AND (v.acao NOT IN ('windows_update_buscar', 'papel_de_parede_ler') OR NOT acao_detalhes_validos(p_detalhes)) THEN
    RAISE EXCEPTION 'resultado_invalido' USING ERRCODE = '22023';
  END IF;
  UPDATE acoes_remotas SET concluida_em = now(), resultado = p_resultado, codigo_resultado = p_codigo, numeros = p_numeros,
    detalhes = nullif(p_detalhes, '[]'::jsonb) WHERE id = v.id;
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
  VALUES (v.maquina_id, v.cliente_id, NULL, 'acao_remota_concluida',
    jsonb_build_object('acao', v.acao, 'id', v.id, 'resultado', p_resultado, 'codigo', p_codigo, 'numeros', coalesce(p_numeros, '{}'::jsonb)));
  IF v.acao = 'renomear_computador' AND p_resultado = 'concluida'
     AND p_codigo IN ('renomeado', 'renomeado_sem_reinicio')
     AND v.atualizar_nome_sistema AND v.nome_novo IS NOT NULL THEN
    UPDATE maquinas SET nome = v.nome_novo WHERE id = v.maquina_id AND cliente_id = v.cliente_id;
  END IF;
  RETURN 'ok';
END
$$;--> statement-breakpoint

-- ---------- The picture, to the agent ----------
-- Only for an action `papel_de_parede_aplicar` of the agent's OWN machine that was handed to it and is still open (no result yet, handed
-- in the last 15 minutes). Anything else: "nao_encontrado". A token or a fingerprint that is not an agent: "nao_autorizado".
CREATE FUNCTION agente_acao_imagem(p_token_hash text, p_impressao text, p_acao uuid)
RETURNS TABLE (estado text, conteudo bytea, tipo text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
  v_conteudo bytea;
  v_tipo text;
BEGIN
  IF a.id IS NULL THEN
    RETURN QUERY SELECT 'nao_autorizado'::text, NULL::bytea, NULL::text;
    RETURN;
  END IF;
  SELECT p.conteudo, p.tipo INTO v_conteudo, v_tipo
  FROM acoes_remotas r JOIN papeis_de_parede p ON p.id = r.imagem_id AND p.cliente_id = r.cliente_id
  WHERE r.id = p_acao AND r.maquina_id = a.maquina_id AND r.acao = 'papel_de_parede_aplicar'
    AND r.entregue_em IS NOT NULL AND r.concluida_em IS NULL AND r.entregue_em > now() - interval '15 minutes';
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'nao_encontrado'::text, NULL::bytea, NULL::text;
    RETURN;
  END IF;
  RETURN QUERY SELECT 'ok'::text, v_conteudo, v_tipo;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION agente_acao_imagem(text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION agente_acao_imagem(text, text, uuid) TO glpi_app;
