-- ==========================================================================================
-- Windows tweaks, phase 3 part 2 (David, 2026-11-21: "pode abrir a exceção pro agente", OneDrive yes, Edge no, DISM released, power plan
-- with the others; docs/superpowers/plans/2026-11-21-ajustes-do-windows-fase-3.md).
-- 1) Twenty-six more tweaks of the fixed catalog, all of the "avancado" class: removal of Store packages and of OneDrive (no way back),
--    optional features of Windows (they ask for a restart), reserved storage, the periodic registry backup and the power plan. The same
--    ids, in the same order, as packages/shared/src/ajustes.ts and apps/agente/internal/ajustes/catalogo.go (tests keep them equal).
-- 2) Applying or undoing a tweak can now take many minutes (a feature may download from Windows Update), so a tweak action keeps the
--    machine busy for 35 minutes instead of 15 (the function of 0065 with that one line changed). The wait of the screen and the
--    "no answer" minutes of packages/shared/src/acoes-remotas.ts follow the same 35.
-- No history table changes.
-- ==========================================================================================

INSERT INTO ajustes_catalogo (id, classe, reinicia) VALUES
  ('apps_noticias_clima_remover', 'avancado', false),
  ('apps_ajuda_dicas_remover', 'avancado', false),
  ('apps_office_hub_remover', 'avancado', false),
  ('apps_solitario_remover', 'avancado', false),
  ('apps_pessoas_remover', 'avancado', false),
  ('apps_power_automate_remover', 'avancado', false),
  ('apps_tarefas_remover', 'avancado', false),
  ('apps_alarmes_gravador_remover', 'avancado', false),
  ('apps_feedback_remover', 'avancado', false),
  ('apps_mapas_remover', 'avancado', false),
  ('apps_seu_telefone_remover', 'avancado', false),
  ('apps_groove_filmes_remover', 'avancado', false),
  ('apps_teams_remover', 'avancado', false),
  ('apps_clipchamp_remover', 'avancado', false),
  ('apps_skype_remover', 'avancado', false),
  ('apps_xbox_remover', 'avancado', false),
  ('onedrive_remover', 'avancado', false),
  ('dotnet_ativar', 'avancado', true),
  ('hyperv_ativar', 'avancado', true),
  ('midia_antiga_ativar', 'avancado', true),
  ('nfs_ativar', 'avancado', true),
  ('wsl_ativar', 'avancado', true),
  ('sandbox_ativar', 'avancado', true),
  ('armazenamento_reservado_desligar', 'avancado', false),
  ('backup_registro_diario_ativar', 'avancado', false),
  ('energia_desempenho_maximo', 'avancado', false);--> statement-breakpoint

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
             AND pedida_em > now() - (CASE WHEN acao = 'correcao_profunda' THEN interval '75 minutes'
                                             WHEN acao IN ('ajuste_aplicar', 'ajuste_desfazer') THEN interval '35 minutes'
                                             ELSE interval '15 minutes' END)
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
