ALTER TYPE "public"."acao_auditoria" ADD VALUE 'lgpd_copia_gerada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'lgpd_copia_baixada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'lgpd_copia_apagada';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'lgpd_exclusao_executada';--> statement-breakpoint
ALTER TYPE "public"."status_solicitacao_lgpd" ADD VALUE 'recusada';--> statement-breakpoint
ALTER TABLE "solicitacoes_lgpd" DROP CONSTRAINT "solicitacoes_lgpd_conclusao";--> statement-breakpoint
ALTER TABLE "solicitacoes_lgpd" ADD COLUMN "motivo_recusa" text;--> statement-breakpoint
ALTER TABLE "solicitacoes_lgpd" ADD COLUMN "copia_conteudo" jsonb;--> statement-breakpoint
ALTER TABLE "solicitacoes_lgpd" ADD COLUMN "copia_gerada_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "solicitacoes_lgpd" ADD COLUMN "copia_expira_em" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "solicitacoes_lgpd_aberta_unica" ON "solicitacoes_lgpd" USING btree ("usuario_id","tipo") WHERE "solicitacoes_lgpd"."status" in ('aberta', 'em_andamento');--> statement-breakpoint
ALTER TABLE "solicitacoes_lgpd" ADD CONSTRAINT "solicitacoes_lgpd_recusa" CHECK (("solicitacoes_lgpd"."status"::text = 'recusada') = ("solicitacoes_lgpd"."motivo_recusa" is not null) and ("solicitacoes_lgpd"."motivo_recusa" is null or length("solicitacoes_lgpd"."motivo_recusa") between 10 and 500));--> statement-breakpoint
ALTER TABLE "solicitacoes_lgpd" ADD CONSTRAINT "solicitacoes_lgpd_copia" CHECK (("solicitacoes_lgpd"."copia_gerada_em" is null) = ("solicitacoes_lgpd"."copia_expira_em" is null) and ("solicitacoes_lgpd"."copia_conteudo" is null or ("solicitacoes_lgpd"."copia_gerada_em" is not null and "solicitacoes_lgpd"."tipo" = 'copia')));--> statement-breakpoint
ALTER TABLE "solicitacoes_lgpd" ADD CONSTRAINT "solicitacoes_lgpd_conclusao" CHECK (("solicitacoes_lgpd"."status"::text in ('concluida', 'recusada')) = ("solicitacoes_lgpd"."concluida_em" is not null));


-- ==========================================================================================
-- Step 13: LGPD requests (copy and deletion) and the customer manager's "Acessos" panel.
-- docs/etapa-4.md, "Regras do passo 13"; docs/retencao.md, "Exclusão a pedido do titular".
-- ==========================================================================================

-- ---------- The person creates a request: the new columns cannot be forged ----------
DROP POLICY solicitacoes_lgpd_criar ON solicitacoes_lgpd;
CREATE POLICY solicitacoes_lgpd_criar ON solicitacoes_lgpd FOR INSERT
  WITH CHECK (
    app_eh_cliente()
    AND usuario_id = app_usuario_id()
    AND cliente_id IN (SELECT app_clientes_visiveis())
    AND status = 'aberta'
    AND concluida_em IS NULL
    AND observacoes_internas IS NULL
    AND motivo_recusa IS NULL
    AND copia_conteudo IS NULL
    AND copia_gerada_em IS NULL
    AND copia_expira_em IS NULL
  );

-- The application may change only these columns of a request. The copy is written ONLY by
-- lgpd_gerar_copia() and wiped ONLY by lgpd_apagar_copias_vencidas().
REVOKE UPDATE ON solicitacoes_lgpd FROM glpi_app;
GRANT UPDATE (status, observacoes_internas, motivo_recusa, concluida_em) ON solicitacoes_lgpd TO glpi_app;

-- ---------- Rules of a request, enforced by the database ----------
-- Transitions: aberta -> em_andamento | recusada; em_andamento -> recusada. "concluida" is
-- reachable only through the two functions below (copy generated, deletion executed). A finished
-- request never changes again, except that an EXPIRED copy is wiped.
CREATE OR REPLACE FUNCTION solicitacoes_lgpd_atualizar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_alteracoes jsonb := '[]'::jsonb;
  v_funcao boolean := coalesce(current_setting('app.lgpd_funcao', true), '') = 'on';
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.cliente_id IS DISTINCT FROM OLD.cliente_id
    OR NEW.usuario_id IS DISTINCT FROM OLD.usuario_id
    OR NEW.tipo IS DISTINCT FROM OLD.tipo
    OR NEW.criada_em IS DISTINCT FROM OLD.criada_em THEN
    RAISE EXCEPTION 'solicitacao_imutavel' USING ERRCODE = '42501';
  END IF;

  IF OLD.status::text IN ('concluida', 'recusada') THEN
    IF OLD.copia_conteudo IS NOT NULL AND NEW.copia_conteudo IS NULL
      AND OLD.copia_expira_em <= now()
      AND NEW.status IS NOT DISTINCT FROM OLD.status
      AND NEW.concluida_em IS NOT DISTINCT FROM OLD.concluida_em
      AND NEW.observacoes_internas IS NOT DISTINCT FROM OLD.observacoes_internas
      AND NEW.motivo_recusa IS NOT DISTINCT FROM OLD.motivo_recusa
      AND NEW.copia_gerada_em IS NOT DISTINCT FROM OLD.copia_gerada_em
      AND NEW.copia_expira_em IS NOT DISTINCT FROM OLD.copia_expira_em THEN
      INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
      VALUES (app_usuario_id(), 'lgpd_copia_apagada', 'solicitacoes_lgpd', NEW.id, NEW.cliente_id);
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'solicitacao_concluida' USING ERRCODE = 'P0001';
  END IF;

  IF (NEW.copia_conteudo IS DISTINCT FROM OLD.copia_conteudo
      OR NEW.copia_gerada_em IS DISTINCT FROM OLD.copia_gerada_em
      OR NEW.copia_expira_em IS DISTINCT FROM OLD.copia_expira_em) AND NOT v_funcao THEN
    RAISE EXCEPTION 'solicitacao_copia_so_pela_funcao' USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status::text = 'aberta' AND NEW.status::text IN ('em_andamento', 'recusada'))
      OR (OLD.status::text = 'em_andamento' AND NEW.status::text = 'recusada')
      OR (NEW.status::text = 'concluida' AND v_funcao)
    ) THEN
      RAISE EXCEPTION 'solicitacao_transicao' USING ERRCODE = 'P0001';
    END IF;
    v_alteracoes := v_alteracoes || jsonb_build_object(
      'campo', 'status', 'antes', OLD.status::text, 'depois', NEW.status::text);
  END IF;
  IF NEW.observacoes_internas IS DISTINCT FROM OLD.observacoes_internas THEN
    v_alteracoes := v_alteracoes || jsonb_build_object('campo', 'observacoes_internas', 'alterado', true);
  END IF;
  IF NEW.motivo_recusa IS DISTINCT FROM OLD.motivo_recusa THEN
    v_alteracoes := v_alteracoes || jsonb_build_object('campo', 'motivo_recusa', 'alterado', true);
  END IF;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, detalhes)
  VALUES (app_usuario_id(), 'solicitacao_lgpd_atualizada', 'solicitacoes_lgpd', NEW.id,
    NEW.cliente_id, jsonb_build_object('alteracoes', v_alteracoes));
  RETURN NEW;
END
$$;

-- ---------- The copy: ONLY the personal data of whoever asked ----------
-- Content rules live here, in one reviewed place (docs/etapa-4.md): name, e-mail, phone given on
-- tickets, the tickets the person OPENED, the comments the person WROTE (public ones), the WhatsApp
-- consent dates and the access records of the own account. Never: machines, IPs, AnyDesk IDs,
-- internal comments, the team's replies, anything about colleagues or other customers.
CREATE FUNCTION lgpd_gerar_copia(p_id uuid) RETURNS timestamptz
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  s solicitacoes_lgpd;
  v jsonb;
  v_expira timestamptz := now() + interval '7 days';
  v_chamados integer;
BEGIN
  IF NOT (app_eh_equipe() AND app_tem_permissao('atender_solicitacoes_lgpd')) THEN
    RAISE EXCEPTION 'lgpd_sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM solicitacoes_lgpd
  WHERE id = p_id AND cliente_id IN (SELECT app_clientes_visiveis()) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'lgpd_nao_encontrada' USING ERRCODE = 'P0002';
  END IF;
  IF s.tipo::text <> 'copia' THEN
    RAISE EXCEPTION 'lgpd_tipo_invalido' USING ERRCODE = 'P0001';
  END IF;
  IF s.status::text <> 'em_andamento' THEN
    RAISE EXCEPTION 'lgpd_estado_invalido' USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*) INTO v_chamados FROM chamados c WHERE c.solicitante_id = s.usuario_id;

  SELECT jsonb_build_object(
    'gerado_em', now(),
    'titular', (
      SELECT jsonb_build_object('nome', u.nome, 'email', u.email, 'conta_criada_em', u.criado_em)
      FROM usuarios u WHERE u.id = s.usuario_id
    ),
    'telefones_informados', coalesce((
      SELECT jsonb_agg(DISTINCT c.contato_retorno)
      FROM chamados c WHERE c.solicitante_id = s.usuario_id AND c.contato_retorno IS NOT NULL
    ), '[]'::jsonb),
    'chamados_abertos', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'numero', cl.codigo_cliente || '-' || c.numero,
        'titulo', c.titulo,
        'descricao', c.descricao,
        'urgencia', c.urgencia_declarada,
        'situacao', CASE c.status::text
          WHEN 'aberto' THEN 'Recebido, aguardando atendimento'
          WHEN 'em_atendimento' THEN 'Em atendimento'
          WHEN 'aguardando_cliente' THEN 'Precisamos de uma resposta sua'
          WHEN 'aguardando_peca' THEN 'Aguardando peça'
          WHEN 'visita_agendada' THEN 'Visita marcada'
          WHEN 'resolvido' THEN 'Resolvido'
          ELSE 'Encerrado' END,
        'aberto_em', c.aberto_em,
        'contato_para_retorno', c.contato_retorno,
        'solucao_informada', CASE WHEN c.status::text IN ('resolvido', 'fechado') THEN c.resumo_solucao END
      ) ORDER BY c.aberto_em)
      FROM chamados c JOIN clientes cl ON cl.id = c.cliente_id
      WHERE c.solicitante_id = s.usuario_id
    ), '[]'::jsonb),
    'comentarios_escritos', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'chamado', cl.codigo_cliente || '-' || c.numero, 'texto', cc.texto, 'em', cc.criado_em
      ) ORDER BY cc.criado_em)
      FROM chamado_comentarios cc
      JOIN chamados c ON c.id = cc.chamado_id
      JOIN clientes cl ON cl.id = c.cliente_id
      WHERE cc.autor_id = s.usuario_id AND NOT cc.interno
    ), '[]'::jsonb),
    'aceite_whatsapp', (
      SELECT jsonb_build_object('aceito_em', u.consentimento_whatsapp_em, 'retirado_em', u.consentimento_whatsapp_retirado_em)
      FROM usuarios u WHERE u.id = s.usuario_id
    ),
    'registros_de_acesso_da_conta', coalesce((
      SELECT jsonb_agg(jsonb_build_object('quando', a.ocorrido_em, 'acao', a.acao::text) ORDER BY a.ocorrido_em)
      FROM auditoria a
      WHERE a.usuario_id = s.usuario_id
        AND a.acao::text IN ('login_sucesso', 'logout', 'mfa_ativado', 'convite_aceito', 'senha_redefinida',
          'chamado_aberto', 'chamado_comentado', 'chamado_confirmado', 'chamado_reaberto',
          'anexo_enviado', 'anexo_baixado', 'consentimento_whatsapp_dado', 'consentimento_whatsapp_retirado',
          'solicitacao_lgpd_criada')
    ), '[]'::jsonb)
  ) INTO v;

  PERFORM set_config('app.lgpd_funcao', 'on', true);
  UPDATE solicitacoes_lgpd SET
    copia_conteudo = v,
    copia_gerada_em = now(),
    copia_expira_em = v_expira,
    status = 'concluida',
    concluida_em = now(),
    observacoes_internas = concat_ws(E'\n', observacoes_internas,
      'Cópia gerada com ' || v_chamados || ' chamado(s). Fica disponível por 7 dias e é apagada depois.')
  WHERE id = s.id;
  PERFORM set_config('app.lgpd_funcao', 'off', true);

  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'lgpd_copia_gerada', 'solicitacoes_lgpd', s.id, s.cliente_id);
  RETURN v_expira;
END
$$;

-- ---------- The deletion: anonymize what must be kept, delete what may go ----------
-- Never automatic: a person of the team with atender_solicitacoes_lgpd calls it after reviewing the
-- request. The audit and the other history tables are NOT touched (insert only, retention duty):
-- they keep pointing to the user id, which no longer identifies anyone. Returns the e-mail the
-- account had, so the API can send the "account deactivated" notice (step 12) after the commit.
CREATE FUNCTION lgpd_executar_exclusao(p_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  s solicitacoes_lgpd;
  u usuarios;
  v_email text;
  v_chamados integer;
BEGIN
  IF NOT (app_eh_equipe() AND app_tem_permissao('atender_solicitacoes_lgpd')) THEN
    RAISE EXCEPTION 'lgpd_sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM solicitacoes_lgpd
  WHERE id = p_id AND cliente_id IN (SELECT app_clientes_visiveis()) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'lgpd_nao_encontrada' USING ERRCODE = 'P0002';
  END IF;
  IF s.tipo::text <> 'exclusao' THEN
    RAISE EXCEPTION 'lgpd_tipo_invalido' USING ERRCODE = 'P0001';
  END IF;
  IF s.status::text <> 'em_andamento' THEN
    RAISE EXCEPTION 'lgpd_estado_invalido' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO u FROM usuarios WHERE id = s.usuario_id FOR UPDATE;
  IF u.tipo::text <> 'cliente' THEN
    RAISE EXCEPTION 'lgpd_titular_invalido' USING ERRCODE = 'P0001';
  END IF;
  -- An account shared with another customer would anonymize records of that customer too.
  IF EXISTS (SELECT 1 FROM usuario_cliente x WHERE x.usuario_id = u.id AND x.cliente_id <> s.cliente_id) THEN
    RAISE EXCEPTION 'lgpd_conta_compartilhada' USING ERRCODE = 'P0001';
  END IF;
  v_email := u.email;
  SELECT count(*) INTO v_chamados FROM chamados c WHERE c.solicitante_id = u.id;

  -- Deactivate at once and end every session.
  UPDATE usuarios SET
    ativo = false,
    nome = 'Usuário removido',
    email = 'removido-' || u.id::text || '@anonimizado.invalid',
    senha_hash = '!anonimizado',
    mfa_ativo = false,
    mfa_segredo = NULL,
    consentimento_whatsapp_em = NULL,
    consentimento_whatsapp_retirado_em = NULL
  WHERE id = u.id;
  UPDATE sessoes_login SET revogada_em = now() WHERE usuario_id = u.id AND revogada_em IS NULL;

  -- Kept for the service record, without the person: tickets lose name and phone.
  UPDATE chamados SET solicitante_nome = 'Usuário removido', contato_retorno = NULL
  WHERE solicitante_id = u.id;

  -- Deleted: nothing here is needed to prove the service or a legal duty.
  DELETE FROM preferencias_aviso WHERE usuario_id = u.id;
  DELETE FROM redefinicoes_senha WHERE usuario_id = u.id;
  DELETE FROM usuario_cliente_unidades WHERE usuario_id = u.id;
  DELETE FROM convites WHERE lower(email) = v_email;
  DELETE FROM tentativas_login WHERE lower(email) = v_email;

  PERFORM set_config('app.lgpd_funcao', 'on', true);
  UPDATE solicitacoes_lgpd SET
    status = 'concluida',
    concluida_em = now(),
    observacoes_internas = concat_ws(E'\n', observacoes_internas,
      'Exclusão executada: conta desativada e anonimizada; ' || v_chamados
      || ' chamado(s) mantido(s), sem nome e telefone. Auditoria, comentários e eventos mantidos por obrigação de retenção.')
  WHERE id = s.id;
  PERFORM set_config('app.lgpd_funcao', 'off', true);

  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'lgpd_exclusao_executada', 'usuarios', u.id, s.cliente_id);
  RETURN v_email;
END
$$;

-- ---------- Copies expire after 7 days: the job wipes the content ----------
CREATE FUNCTION lgpd_apagar_copias_vencidas() RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH apagadas AS (
    UPDATE solicitacoes_lgpd SET copia_conteudo = NULL
    WHERE copia_conteudo IS NOT NULL AND copia_expira_em <= now()
    RETURNING 1
  )
  SELECT count(*)::integer FROM apagadas
$$;

-- ---------- "Acessos": what the customer manager may see ----------
-- Actions of the users of the manager's OWN customer, from the audit, and only these kinds: logins
-- (and whether the device was new), accepted invitations, deactivations, tickets opened, comments,
-- confirmations, reopenings and downloads. No IP, no internal note, no LGPD request, nothing done
-- by the store's team, nothing of another customer. A login of an account shared with another
-- customer is not shown (it cannot be told apart).
CREATE FUNCTION portal_acessos(p_limite integer)
RETURNS TABLE (quando timestamptz, usuario text, acao text, dispositivo_novo boolean, alvo text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH meus_clientes AS (
    SELECT uc.cliente_id FROM usuario_cliente uc
    WHERE app_eh_cliente() AND uc.usuario_id = app_usuario_id() AND uc.e_gestor_do_cliente
  ),
  pessoas AS (
    SELECT uc.usuario_id FROM usuario_cliente uc JOIN usuarios p ON p.id = uc.usuario_id
    WHERE uc.cliente_id IN (SELECT cliente_id FROM meus_clientes) AND p.tipo::text = 'cliente'
  )
  SELECT a.ocorrido_em, u.nome, a.acao::text,
    coalesce((a.detalhes ->> 'dispositivo_novo')::boolean, false),
    CASE WHEN a.acao::text = 'usuario_desativado' THEN alvo.nome END
  FROM auditoria a
  JOIN usuarios u ON u.id = a.usuario_id
  LEFT JOIN usuarios alvo ON alvo.id = a.entidade_id AND a.acao::text = 'usuario_desativado'
  WHERE a.usuario_id IN (SELECT usuario_id FROM pessoas)
    AND u.tipo::text = 'cliente'
    AND a.acao::text IN ('login_sucesso', 'convite_aceito', 'usuario_desativado', 'chamado_aberto',
      'chamado_comentado', 'chamado_confirmado', 'chamado_reaberto', 'anexo_baixado')
    AND (
      a.cliente_id IN (SELECT cliente_id FROM meus_clientes)
      OR (
        a.acao::text IN ('login_sucesso', 'convite_aceito')
        AND NOT EXISTS (
          SELECT 1 FROM usuario_cliente x
          WHERE x.usuario_id = a.usuario_id AND x.cliente_id NOT IN (SELECT cliente_id FROM meus_clientes)
        )
      )
    )
  ORDER BY a.ocorrido_em DESC
  LIMIT least(greatest(coalesce(p_limite, 200), 1), 500)
$$;

REVOKE ALL ON FUNCTION lgpd_gerar_copia(uuid), lgpd_executar_exclusao(uuid),
  lgpd_apagar_copias_vencidas(), portal_acessos(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION lgpd_gerar_copia(uuid), lgpd_executar_exclusao(uuid), portal_acessos(integer)
  TO glpi_app;
GRANT EXECUTE ON FUNCTION lgpd_apagar_copias_vencidas() TO glpi_sistema;
