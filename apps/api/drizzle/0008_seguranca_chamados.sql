-- Stage 3 security layer: tickets, events, comments, pauses, visits, remote sessions,
-- SLA configuration and notifications. Same model as before: visibility derives from
-- app.usuario_id. Scheduled jobs use glpi_sistema (BYPASSRLS, minimal grants).

-- ---------- Helpers ----------

-- Tickets the current user has handled: current or former assignee, or opened a session.
CREATE FUNCTION app_chamados_atendidos() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT c.id FROM chamados c WHERE c.responsavel_id = app_usuario_id()
  UNION
  SELECT e.chamado_id FROM chamado_eventos e
  WHERE e.tipo IN ('assumido', 'atribuido') AND e.dados ->> 'responsavel_id' = app_usuario_id()::text
  UNION
  SELECT s.chamado_id FROM sessoes_remotas s WHERE s.tecnico_id = app_usuario_id()
$$;

-- Used to tell "not found" from "outside your portfolio" (audited as acesso_negado).
CREATE FUNCTION app_registro_existe(p_tabela text, p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN CASE p_tabela
    WHEN 'clientes' THEN EXISTS (SELECT 1 FROM clientes WHERE id = p_id)
    WHEN 'maquinas' THEN EXISTS (SELECT 1 FROM maquinas WHERE id = p_id)
    WHEN 'chamados' THEN EXISTS (SELECT 1 FROM chamados WHERE id = p_id)
    ELSE false
  END;
END
$$;

-- Valid status transitions. Mirrors TRANSICOES in packages/shared/src/chamados.ts
-- (a test compares every pair).
CREATE FUNCTION chamado_transicao_valida(de status_chamado, para status_chamado) RETURNS boolean
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE de
    WHEN 'aberto' THEN para IN ('em_atendimento', 'aguardando_cliente', 'aguardando_peca', 'visita_agendada', 'resolvido')
    WHEN 'em_atendimento' THEN para IN ('aguardando_cliente', 'aguardando_peca', 'visita_agendada', 'resolvido')
    WHEN 'aguardando_cliente' THEN para IN ('em_atendimento', 'aguardando_peca', 'visita_agendada', 'resolvido')
    WHEN 'aguardando_peca' THEN para IN ('em_atendimento', 'aguardando_cliente', 'visita_agendada', 'resolvido')
    WHEN 'visita_agendada' THEN para IN ('em_atendimento', 'aguardando_cliente', 'aguardando_peca', 'resolvido')
    WHEN 'resolvido' THEN para IN ('fechado', 'aberto')
    WHEN 'fechado' THEN para = 'aberto'
    ELSE false
  END
$$;

-- ---------- auditoria.detalhes: keys for sensitive reads and denied access ----------

CREATE OR REPLACE FUNCTION auditoria_detalhes_validos(d jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE
    WHEN d IS NULL THEN true
    WHEN jsonb_typeof(d) <> 'object' THEN false
    WHEN EXISTS (
      SELECT 1 FROM jsonb_object_keys(d) k
      WHERE k NOT IN (
        'motivo', 'perfis_antes', 'perfis_depois',
        'permissoes_antes', 'permissoes_depois', 'dispositivo_novo',
        'alteracoes', 'importacao',
        'campo', 'maquina_id', 'chamado_id', 'recurso', 'recurso_id'
      )
    ) THEN false
    WHEN d ? 'alteracoes' AND jsonb_typeof(d -> 'alteracoes') <> 'array' THEN false
    WHEN d ? 'alteracoes' AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(d -> 'alteracoes') e
      WHERE e ->> 'campo' IN ('anydesk_id', 'observacoes_internas')
        AND (e ? 'antes' OR e ? 'depois')
    ) THEN false
    ELSE true
  END
$$;

-- ---------- Ticket number: per customer, no gaps ----------
-- An advisory lock per customer serializes concurrent inserts; if the transaction fails,
-- nothing is consumed (unlike a sequence), so numbers never skip.

CREATE FUNCTION chamados_numerar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status <> 'aberto' THEN
    RAISE EXCEPTION 'chamado_deve_comecar_aberto' USING ERRCODE = 'P0001';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('chamados:' || NEW.cliente_id::text, 0));
  SELECT coalesce(max(numero), 0) + 1 INTO NEW.numero FROM chamados WHERE cliente_id = NEW.cliente_id;
  RETURN NEW;
END
$$;

CREATE TRIGGER chamados_numerar
BEFORE INSERT ON chamados
FOR EACH ROW EXECUTE FUNCTION chamados_numerar();

-- ---------- Status: transitions, events and pauses ----------

CREATE FUNCTION chamados_validar_status() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT chamado_transicao_valida(OLD.status, NEW.status) THEN
      RAISE EXCEPTION 'transicao_invalida' USING ERRCODE = 'P0001',
        DETAIL = OLD.status::text || ' -> ' || NEW.status::text;
    END IF;
    IF OLD.status = 'fechado' AND OLD.fechado_em < now() - interval '7 days' THEN
      RAISE EXCEPTION 'reabertura_expirada' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF NEW.cliente_id IS DISTINCT FROM OLD.cliente_id OR NEW.numero IS DISTINCT FROM OLD.numero THEN
    RAISE EXCEPTION 'chamado_identidade_imutavel' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER chamados_validar_status
BEFORE UPDATE ON chamados
FOR EACH ROW EXECUTE FUNCTION chamados_validar_status();

-- Written by the database so no path can skip them. SECURITY DEFINER: the application has
-- no direct write access to pausas.
CREATE FUNCTION chamados_registrar_status() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO chamado_eventos (chamado_id, cliente_id, tipo, autor_id, dados)
    VALUES (NEW.id, NEW.cliente_id, 'aberto', app_usuario_id(),
      jsonb_build_object('urgencia_declarada', NEW.urgencia_declarada, 'chamado_origem_id', NEW.chamado_origem_id));
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO chamado_eventos (chamado_id, cliente_id, tipo, autor_id, dados)
    VALUES (NEW.id, NEW.cliente_id, 'status_alterado', app_usuario_id(),
      jsonb_build_object('de', OLD.status, 'para', NEW.status));
    IF OLD.status IN ('aguardando_cliente', 'aguardando_peca', 'visita_agendada') THEN
      UPDATE pausas SET fim = now() WHERE chamado_id = NEW.id AND fim IS NULL;
    END IF;
    IF NEW.status IN ('aguardando_cliente', 'aguardando_peca', 'visita_agendada') THEN
      INSERT INTO pausas (chamado_id, cliente_id, motivo)
      VALUES (NEW.id, NEW.cliente_id, NEW.status::text::motivo_pausa);
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER chamados_registrar_status
AFTER INSERT OR UPDATE ON chamados
FOR EACH ROW EXECUTE FUNCTION chamados_registrar_status();

-- ---------- Remote sessions: insert only, plus a single closing update ----------

ALTER TABLE sessoes_remotas
  ADD CONSTRAINT sessoes_remotas_sem_agente CHECK (confirmada_pelo_agente = false);

CREATE FUNCTION sessoes_remotas_validar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_chamado chamados;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO v_chamado FROM chamados WHERE id = NEW.chamado_id;
    IF NOT FOUND OR v_chamado.status IN ('resolvido', 'fechado') THEN
      RAISE EXCEPTION 'sessao_exige_chamado_aberto' USING ERRCODE = 'P0001';
    END IF;
    IF v_chamado.maquina_id IS DISTINCT FROM NEW.maquina_id THEN
      RAISE EXCEPTION 'sessao_maquina_diferente_do_chamado' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.resultado <> 'tentativa' OR NEW.encerrada_em IS NOT NULL THEN
      RAISE EXCEPTION 'sessao_deve_comecar_como_tentativa' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  -- UPDATE: only the closing transition, once.
  IF OLD.resultado <> 'tentativa' OR OLD.encerrada_em IS NOT NULL
     OR NEW.resultado = 'tentativa' OR NEW.encerrada_em IS NULL
     OR (NEW.id, NEW.chamado_id, NEW.maquina_id, NEW.tecnico_id, NEW.cliente_id, NEW.modo,
         NEW.pessoa_aceitou_nome, NEW.iniciada_em, NEW.confirmada_pelo_agente)
        IS DISTINCT FROM
        (OLD.id, OLD.chamado_id, OLD.maquina_id, OLD.tecnico_id, OLD.cliente_id, OLD.modo,
         OLD.pessoa_aceitou_nome, OLD.iniciada_em, OLD.confirmada_pelo_agente)
  THEN
    RAISE EXCEPTION 'sessao_imutavel' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER sessoes_remotas_validar
BEFORE INSERT OR UPDATE ON sessoes_remotas
FOR EACH ROW EXECUTE FUNCTION sessoes_remotas_validar();

-- ---------- Row Level Security ----------

ALTER TABLE chamados ENABLE ROW LEVEL SECURITY;
CREATE POLICY chamados_ler ON chamados FOR SELECT
  USING (
    (app_eh_equipe() AND (cliente_id IN (SELECT app_clientes_visiveis()) OR id IN (SELECT app_chamados_atendidos())))
    OR (
      app_usuario_tipo() = 'cliente'
      AND app_tem_permissao('ver_chamados')
      AND cliente_id IN (SELECT app_clientes_visiveis())
      AND (unidade_id IS NULL OR unidade_id IN (SELECT app_unidades_visiveis()))
    )
  );
CREATE POLICY chamados_abrir ON chamados FOR INSERT
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('abrir_chamados') AND cliente_id IN (SELECT app_clientes_visiveis()));
CREATE POLICY chamados_atender ON chamados FOR UPDATE
  USING (
    app_eh_equipe() AND app_tem_permissao('atender_chamados')
    AND (cliente_id IN (SELECT app_clientes_visiveis()) OR id IN (SELECT app_chamados_atendidos()))
  )
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('atender_chamados'));

-- Child tables follow ticket visibility through a subquery on chamados (which applies
-- the chamados policy above).
ALTER TABLE chamado_eventos ENABLE ROW LEVEL SECURITY;
CREATE POLICY chamado_eventos_ler ON chamado_eventos FOR SELECT
  USING (app_eh_equipe() AND chamado_id IN (SELECT id FROM chamados));
CREATE POLICY chamado_eventos_inserir ON chamado_eventos FOR INSERT
  WITH CHECK (app_eh_equipe() AND chamado_id IN (SELECT id FROM chamados));

-- Internal comments never reach customer users (criterion 18).
ALTER TABLE chamado_comentarios ENABLE ROW LEVEL SECURITY;
CREATE POLICY chamado_comentarios_ler ON chamado_comentarios FOR SELECT
  USING (chamado_id IN (SELECT id FROM chamados) AND (app_eh_equipe() OR interno = false));
CREATE POLICY chamado_comentarios_inserir ON chamado_comentarios FOR INSERT
  WITH CHECK (app_eh_equipe() AND autor_id = app_usuario_id() AND chamado_id IN (SELECT id FROM chamados));

ALTER TABLE pausas ENABLE ROW LEVEL SECURITY;
CREATE POLICY pausas_ler ON pausas FOR SELECT
  USING (app_eh_equipe() AND chamado_id IN (SELECT id FROM chamados));

ALTER TABLE visitas ENABLE ROW LEVEL SECURITY;
CREATE POLICY visitas_ler ON visitas FOR SELECT
  USING (app_eh_equipe() AND chamado_id IN (SELECT id FROM chamados));
CREATE POLICY visitas_gravar ON visitas FOR INSERT
  WITH CHECK (app_eh_equipe() AND app_tem_permissao('atender_chamados') AND chamado_id IN (SELECT id FROM chamados));
CREATE POLICY visitas_alterar ON visitas FOR UPDATE
  USING (app_eh_equipe() AND app_tem_permissao('atender_chamados') AND chamado_id IN (SELECT id FROM chamados))
  WITH CHECK (app_eh_equipe() AND chamado_id IN (SELECT id FROM chamados));

-- Sessions: all with ver_sessoes_remotas_todas; otherwise only tickets the user handled.
ALTER TABLE sessoes_remotas ENABLE ROW LEVEL SECURITY;
CREATE POLICY sessoes_remotas_ler ON sessoes_remotas FOR SELECT
  USING (
    app_eh_equipe()
    AND chamado_id IN (SELECT id FROM chamados)
    AND (
      app_tem_permissao('ver_sessoes_remotas_todas')
      OR (app_tem_permissao('ver_sessoes_remotas') AND chamado_id IN (SELECT app_chamados_atendidos()))
    )
  );
CREATE POLICY sessoes_remotas_iniciar ON sessoes_remotas FOR INSERT
  WITH CHECK (
    app_eh_equipe() AND app_tem_permissao('conectar_remoto')
    AND tecnico_id = app_usuario_id()
    AND chamado_id IN (SELECT id FROM chamados)
  );
CREATE POLICY sessoes_remotas_encerrar ON sessoes_remotas FOR UPDATE
  USING (app_eh_equipe() AND (tecnico_id = app_usuario_id() OR app_tem_permissao('atribuir_chamados')))
  WITH CHECK (app_eh_equipe());

-- Configuration: readable by the team, written with gerenciar_expediente.
ALTER TABLE politicas_sla ENABLE ROW LEVEL SECURITY;
CREATE POLICY politicas_sla_ler ON politicas_sla FOR SELECT
  USING (app_eh_equipe() AND (cliente_id IS NULL OR cliente_id IN (SELECT app_clientes_visiveis())));
CREATE POLICY politicas_sla_gravar ON politicas_sla FOR ALL
  USING (app_tem_permissao('gerenciar_expediente'))
  WITH CHECK (app_tem_permissao('gerenciar_expediente'));

ALTER TABLE horarios_expediente ENABLE ROW LEVEL SECURITY;
CREATE POLICY horarios_expediente_ler ON horarios_expediente FOR SELECT USING (app_eh_equipe());
CREATE POLICY horarios_expediente_gravar ON horarios_expediente FOR ALL
  USING (app_tem_permissao('gerenciar_expediente'))
  WITH CHECK (app_tem_permissao('gerenciar_expediente'));

ALTER TABLE feriados ENABLE ROW LEVEL SECURITY;
CREATE POLICY feriados_ler ON feriados FOR SELECT USING (app_eh_equipe());
CREATE POLICY feriados_gravar ON feriados FOR ALL
  USING (app_tem_permissao('gerenciar_expediente'))
  WITH CHECK (app_tem_permissao('gerenciar_expediente'));

ALTER TABLE categorias ENABLE ROW LEVEL SECURITY;
CREATE POLICY categorias_ler ON categorias FOR SELECT
  USING (cliente_id IS NULL OR cliente_id IN (SELECT app_clientes_visiveis()));

-- Panel notifications: one's own; failed group deliveries visible to managers.
ALTER TABLE notificacoes ENABLE ROW LEVEL SECURITY;
CREATE POLICY notificacoes_ler ON notificacoes FOR SELECT
  USING (
    destinatario_id = app_usuario_id()
    OR (destinatario_id IS NULL AND status = 'falhou' AND app_tem_permissao('ver_relatorios'))
  );
CREATE POLICY notificacoes_criar ON notificacoes FOR INSERT WITH CHECK (app_eh_equipe());
CREATE POLICY notificacoes_marcar_lida ON notificacoes FOR UPDATE
  USING (destinatario_id = app_usuario_id())
  WITH CHECK (destinatario_id = app_usuario_id());

ALTER TABLE notificacao_envios ENABLE ROW LEVEL SECURITY;
CREATE POLICY notificacao_envios_ler ON notificacao_envios FOR SELECT
  USING (notificacao_id IN (SELECT id FROM notificacoes));

-- ---------- Grants: application ----------
-- History tables (chamado_eventos, chamado_comentarios, notificacao_envios): no UPDATE/DELETE.
-- sessoes_remotas: UPDATE only for the single closing transition (trigger).
-- pausas: written only by the status trigger.

GRANT SELECT, INSERT, UPDATE ON chamados, visitas, notificacoes TO glpi_app;
GRANT SELECT, INSERT ON chamado_eventos, chamado_comentarios TO glpi_app;
GRANT SELECT, INSERT, UPDATE ON sessoes_remotas TO glpi_app;
GRANT SELECT ON pausas, categorias, notificacao_envios TO glpi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON politicas_sla, horarios_expediente, feriados TO glpi_app;

REVOKE ALL ON FUNCTION app_chamados_atendidos(), app_registro_existe(text, uuid),
  chamados_numerar(), chamados_registrar_status(), sessoes_remotas_validar()
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_chamados_atendidos(), app_registro_existe(text, uuid),
  chamado_transicao_valida(status_chamado, status_chamado)
TO glpi_app, glpi_sistema;

-- ---------- Grants: scheduled jobs (glpi_sistema) ----------
-- Reads what it needs to compute deadlines and recipients; writes only ticket status
-- (auto-close), events and notifications. No access to machines, AnyDesk IDs or comments.

GRANT USAGE ON SCHEMA public TO glpi_sistema;
GRANT SELECT ON chamados, clientes, usuarios, usuario_perfis, perfis, perfil_permissoes,
  permissoes, usuario_permissoes, politicas_sla, horarios_expediente, feriados, pausas,
  chamado_eventos, notificacoes, notificacao_envios
TO glpi_sistema;
GRANT INSERT ON chamado_eventos, notificacoes, notificacao_envios TO glpi_sistema;
GRANT UPDATE ON chamados, notificacoes TO glpi_sistema;
GRANT EXECUTE ON FUNCTION app_usuario_id() TO glpi_sistema;
