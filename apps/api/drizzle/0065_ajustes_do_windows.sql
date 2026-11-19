-- ==========================================================================================
-- Windows tweaks, phase 1 (David, 2026-11-19; docs/superpowers/specs/2026-11-19-ajustes-do-windows-design.md).
-- Three new actions of the fixed catalog: ajuste_aplicar and ajuste_desfazer carry the ID of a tweak (checked by the API schema, by the
-- request function below against the table ajustes_catalogo, and by a table constraint; the agent checks it again against its own
-- catalog); ajuste_ler carries nothing. Applying and undoing need the new permission aplicar_ajustes (admin and manager); reading needs
-- executar_acoes_remotas. The state of each tweak of each machine is kept in ajustes_da_maquina, written ONLY by the result function of
-- the agent (the application can read it, never write it). No history table changes.
-- ==========================================================================================

CREATE TABLE "ajustes_catalogo" (
  "id" text PRIMARY KEY NOT NULL,
  "classe" text NOT NULL,
  "reinicia" boolean DEFAULT false NOT NULL,
  CONSTRAINT "ajustes_catalogo_id" CHECK ("id" ~ '^[a-z0-9_]{1,60}$'),
  CONSTRAINT "ajustes_catalogo_classe" CHECK ("classe" IN ('essencial', 'avancado'))
);--> statement-breakpoint
-- The same ids, in the same order, as packages/shared/src/ajustes.ts and apps/agente/internal/ajustes/catalogo.go (tests keep them equal).
INSERT INTO ajustes_catalogo (id, classe, reinicia) VALUES
  ('atividades_desligar', 'essencial', false),
  ('hibernacao_desligar', 'essencial', false),
  ('localizacao_desligar', 'essencial', false),
  ('sugestoes_loja_reduzir', 'essencial', false),
  ('entrega_p2p_desligar', 'essencial', false),
  ('wpbt_desligar', 'essencial', true),
  ('metadados_dispositivo_rede_bloquear', 'essencial', false),
  ('indexacao_desligar', 'essencial', false);--> statement-breakpoint
GRANT SELECT ON ajustes_catalogo TO glpi_app;--> statement-breakpoint

CREATE TABLE "ajustes_da_maquina" (
  "maquina_id" uuid NOT NULL,
  "cliente_id" uuid NOT NULL,
  "ajuste" text NOT NULL,
  "estado" text NOT NULL,
  "atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
  "por_id" uuid,
  CONSTRAINT "ajustes_da_maquina_pk" PRIMARY KEY ("maquina_id", "ajuste"),
  CONSTRAINT "ajustes_da_maquina_maquina_fk" FOREIGN KEY ("maquina_id", "cliente_id") REFERENCES "public"."maquinas"("id", "cliente_id"),
  CONSTRAINT "ajustes_da_maquina_ajuste_fk" FOREIGN KEY ("ajuste") REFERENCES "public"."ajustes_catalogo"("id"),
  CONSTRAINT "ajustes_da_maquina_usuario_fk" FOREIGN KEY ("por_id") REFERENCES "public"."usuarios"("id"),
  CONSTRAINT "ajustes_da_maquina_estado" CHECK ("estado" IN ('aplicado', 'nao_aplicado', 'parcial', 'desconhecido'))
);--> statement-breakpoint
ALTER TABLE ajustes_da_maquina ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY ajustes_da_maquina_ler ON ajustes_da_maquina FOR SELECT
  USING (app_eh_equipe() AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
GRANT SELECT ON ajustes_da_maquina TO glpi_app;--> statement-breakpoint

-- ---------- The table of actions ----------
ALTER TABLE acoes_remotas DROP CONSTRAINT acoes_remotas_acao_valida;--> statement-breakpoint
ALTER TABLE acoes_remotas ADD CONSTRAINT acoes_remotas_acao_valida CHECK (acao IN
  ('impressora_reiniciar', 'impressora_limpar_fila', 'rede_limpar_dns', 'rede_renovar_ip', 'limpar_temporarios', 'reiniciar', 'gerar_nfo',
   'renomear_computador', 'correcao_rapida', 'correcao_profunda', 'rede_redefinir', 'windows_update_buscar', 'servico_parar',
   'servico_iniciar', 'servico_reiniciar', 'programa_desinstalar', 'medir_temperatura', 'papel_de_parede_aplicar', 'papel_de_parede_ler',
   'ajuste_aplicar', 'ajuste_desfazer', 'ajuste_ler'));--> statement-breakpoint

ALTER TABLE acoes_remotas DROP CONSTRAINT acoes_remotas_parametros;--> statement-breakpoint
ALTER TABLE acoes_remotas ADD CONSTRAINT acoes_remotas_parametros CHECK (
  (acao = 'renomear_computador' AND nome_novo IS NOT NULL AND alvo IS NULL)
  OR (acao IN ('servico_parar', 'servico_iniciar', 'servico_reiniciar', 'programa_desinstalar', 'ajuste_aplicar', 'ajuste_desfazer')
      AND alvo IS NOT NULL AND nome_novo IS NULL AND NOT reiniciar_depois AND NOT atualizar_nome_sistema)
  OR (acao <> 'renomear_computador'
      AND acao NOT IN ('servico_parar', 'servico_iniciar', 'servico_reiniciar', 'programa_desinstalar', 'ajuste_aplicar', 'ajuste_desfazer')
      AND nome_novo IS NULL AND alvo IS NULL AND NOT reiniciar_depois AND NOT atualizar_nome_sistema));--> statement-breakpoint

ALTER TABLE acoes_remotas DROP CONSTRAINT acoes_remotas_alvo;--> statement-breakpoint
ALTER TABLE acoes_remotas ADD CONSTRAINT acoes_remotas_alvo CHECK (
  alvo IS NULL
  OR (acao LIKE 'servico\_%' AND alvo ~ '^[A-Za-z0-9_.-]{1,80}$')
  OR (acao = 'programa_desinstalar' AND char_length(alvo) BETWEEN 1 AND 200 AND alvo !~ '[\u0001-\u001f\u007f-\u009f]')
  OR (acao IN ('ajuste_aplicar', 'ajuste_desfazer') AND alvo ~ '^[a-z0-9_]{1,60}$'));--> statement-breakpoint

ALTER TABLE acoes_remotas DROP CONSTRAINT acoes_remotas_detalhes;--> statement-breakpoint
ALTER TABLE acoes_remotas ADD CONSTRAINT acoes_remotas_detalhes CHECK (acao_detalhes_validos(detalhes)
  AND (detalhes IS NULL OR acao IN ('windows_update_buscar', 'papel_de_parede_ler', 'ajuste_ler')));--> statement-breakpoint

-- ---------- Asking for an action (the function of 0056 with the three tweak actions) ----------
CREATE OR REPLACE FUNCTION acao_remota_pedir(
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
  -- The tweaks (2026-11-19): the target is the id of a tweak of the catalog, not a name from the inventory.
  v_ajuste boolean := p_acao IN ('ajuste_aplicar', 'ajuste_desfazer');
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('executar_acoes_remotas') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  -- Applying or undoing a tweak changes Windows: admin and manager only (David, 2026-11-19). Reading the state is for the team that runs actions.
  IF v_ajuste AND NOT app_tem_permissao('aplicar_ajustes') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM maquinas WHERE id = p_maquina AND cliente_id IN (SELECT app_clientes_visiveis()) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_acao NOT IN ('impressora_reiniciar', 'impressora_limpar_fila', 'rede_limpar_dns', 'rede_renovar_ip', 'limpar_temporarios', 'reiniciar', 'gerar_nfo',
                    'renomear_computador', 'correcao_rapida', 'correcao_profunda', 'rede_redefinir', 'windows_update_buscar',
                    'servico_parar', 'servico_iniciar', 'servico_reiniciar', 'programa_desinstalar', 'medir_temperatura',
                    'papel_de_parede_aplicar', 'papel_de_parede_ler', 'ajuste_aplicar', 'ajuste_desfazer', 'ajuste_ler') THEN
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
  IF v_ajuste THEN
    IF v_alvo IS NULL OR NOT EXISTS (SELECT 1 FROM ajustes_catalogo WHERE id = v_alvo) THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
  ELSIF v_com_alvo THEN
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
  IF EXISTS (SELECT 1 FROM agentes WHERE maquina_id = m.id AND revogado_em IS NULL AND plataforma LIKE 'windows-legado-%') THEN
    RAISE EXCEPTION 'agente_legado';
  END IF;
  IF m.status_agente <> 'com_agente' OR m.ultimo_contato_em IS NULL OR m.ultimo_contato_em < now() - interval '15 minutes'
     OR NOT EXISTS (SELECT 1 FROM agentes WHERE maquina_id = m.id AND revogado_em IS NULL) THEN
    RAISE EXCEPTION 'maquina_offline';
  END IF;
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
          CASE WHEN v_com_alvo OR v_ajuste THEN v_alvo END,
          CASE WHEN p_acao = 'papel_de_parede_aplicar' THEN p_imagem END,
          CASE WHEN p_acao = 'papel_de_parede_aplicar' THEN p_estilo END)
  RETURNING id INTO v_id;
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
  VALUES (m.id, m.cliente_id, app_usuario_id(), 'acao_remota_pedida',
          jsonb_strip_nulls(jsonb_build_object('acao', p_acao, 'id', v_id,
            'nomeNovo', CASE WHEN p_acao = 'renomear_computador' THEN p_nome_novo END,
            'alvo', CASE WHEN v_com_alvo OR v_ajuste THEN v_alvo END,
            'imagemId', CASE WHEN p_acao = 'papel_de_parede_aplicar' THEN p_imagem END,
            'estilo', CASE WHEN p_acao = 'papel_de_parede_aplicar' THEN p_estilo END)));
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'acao_remota_pedida', 'maquinas', m.id, m.cliente_id);
  RETURN v_id;
END
$$;--> statement-breakpoint

-- ---------- The result of an action (the function of 0056; the tweaks write their state) ----------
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
  IF p_detalhes IS NOT NULL AND (v.acao NOT IN ('windows_update_buscar', 'papel_de_parede_ler', 'ajuste_ler') OR NOT acao_detalhes_validos(p_detalhes)) THEN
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
  -- The tweaks (2026-11-19): an apply or undo that worked sets the state of that tweak; a reading sets every line "id:estado" it brought
  -- (only ids of the catalog and known states; anything else is ignored).
  IF p_resultado = 'concluida' AND v.acao IN ('ajuste_aplicar', 'ajuste_desfazer') AND v.alvo IS NOT NULL THEN
    INSERT INTO ajustes_da_maquina (maquina_id, cliente_id, ajuste, estado, atualizado_em, por_id)
    VALUES (v.maquina_id, v.cliente_id, v.alvo, CASE WHEN v.acao = 'ajuste_aplicar' THEN 'aplicado' ELSE 'nao_aplicado' END, now(), v.pedida_por_id)
    ON CONFLICT (maquina_id, ajuste) DO UPDATE SET estado = EXCLUDED.estado, atualizado_em = EXCLUDED.atualizado_em, por_id = EXCLUDED.por_id;
  END IF;
  IF p_resultado = 'concluida' AND v.acao = 'ajuste_ler' AND p_detalhes IS NOT NULL THEN
    INSERT INTO ajustes_da_maquina (maquina_id, cliente_id, ajuste, estado, atualizado_em, por_id)
    SELECT v.maquina_id, v.cliente_id, split_part(e, ':', 1), split_part(e, ':', 2), now(), v.pedida_por_id
    FROM jsonb_array_elements_text(p_detalhes) e
    WHERE e ~ '^[a-z0-9_]{1,60}:[a-z_]{1,20}$'
      AND split_part(e, ':', 1) IN (SELECT id FROM ajustes_catalogo)
      AND split_part(e, ':', 2) IN ('aplicado', 'nao_aplicado', 'parcial', 'desconhecido')
    ON CONFLICT (maquina_id, ajuste) DO UPDATE SET estado = EXCLUDED.estado, atualizado_em = EXCLUDED.atualizado_em, por_id = EXCLUDED.por_id;
  END IF;
  RETURN 'ok';
END
$$;
