-- Reopening rules approved by David on 2026-10-17 (docs/etapa-4.md):
--   * resolvido -> em_atendimento, keeping the technician (requires one);
--   * resolvido -> aberto only when there is no technician;
--   * fechado -> aberto is an explicit exception, allowed only while fechado_em is less than
--     7 calendar days old; fechado -> em_atendimento stays forbidden (etapa-3 criterion 3).
-- Mirrors TRANSICOES in packages/shared/src/chamados.ts (a test compares every pair).

CREATE OR REPLACE FUNCTION chamado_transicao_valida(de status_chamado, para status_chamado) RETURNS boolean
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE de
    WHEN 'aberto' THEN para IN ('em_atendimento', 'aguardando_cliente', 'aguardando_peca', 'visita_agendada', 'resolvido')
    WHEN 'em_atendimento' THEN para IN ('aguardando_cliente', 'aguardando_peca', 'visita_agendada', 'resolvido')
    WHEN 'aguardando_cliente' THEN para IN ('em_atendimento', 'aguardando_peca', 'visita_agendada', 'resolvido')
    WHEN 'aguardando_peca' THEN para IN ('em_atendimento', 'aguardando_cliente', 'visita_agendada', 'resolvido')
    WHEN 'visita_agendada' THEN para IN ('em_atendimento', 'aguardando_cliente', 'aguardando_peca', 'resolvido')
    WHEN 'resolvido' THEN para IN ('fechado', 'em_atendimento', 'aberto')
    WHEN 'fechado' THEN para = 'aberto'
    ELSE false
  END
$$;

CREATE OR REPLACE FUNCTION chamados_validar_status() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT chamado_transicao_valida(OLD.status, NEW.status) THEN
      RAISE EXCEPTION 'transicao_invalida' USING ERRCODE = 'P0001',
        DETAIL = OLD.status::text || ' -> ' || NEW.status::text;
    END IF;
    -- Explicit exception: a closed ticket reopens (to aberto) only within 7 calendar days.
    IF OLD.status = 'fechado' AND (OLD.fechado_em IS NULL OR OLD.fechado_em < now() - interval '7 days') THEN
      RAISE EXCEPTION 'reabertura_expirada' USING ERRCODE = 'P0001';
    END IF;
    -- Reopening a resolved ticket: same technician in em_atendimento, or aberto without one.
    IF OLD.status = 'resolvido' AND NEW.status = 'em_atendimento' AND NEW.responsavel_id IS NULL THEN
      RAISE EXCEPTION 'reabertura_sem_tecnico' USING ERRCODE = 'P0001';
    END IF;
    IF OLD.status = 'resolvido' AND NEW.status = 'aberto' AND NEW.responsavel_id IS NOT NULL THEN
      RAISE EXCEPTION 'reabertura_com_tecnico' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF NEW.cliente_id IS DISTINCT FROM OLD.cliente_id OR NEW.numero IS DISTINCT FROM OLD.numero THEN
    RAISE EXCEPTION 'chamado_identidade_imutavel' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
