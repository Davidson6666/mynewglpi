ALTER TYPE "public"."acao_auditoria" ADD VALUE 'anexo_recusado';--> statement-breakpoint
-- Denied access to an existing attachment is audited as acesso_negado (stage 4), like
-- customers, machines and tickets. The caller always receives the same 404.
CREATE OR REPLACE FUNCTION app_registro_existe(p_tabela text, p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN CASE p_tabela
    WHEN 'clientes' THEN EXISTS (SELECT 1 FROM clientes WHERE id = p_id)
    WHEN 'maquinas' THEN EXISTS (SELECT 1 FROM maquinas WHERE id = p_id)
    WHEN 'chamados' THEN EXISTS (SELECT 1 FROM chamados WHERE id = p_id)
    WHEN 'chamado_anexos' THEN EXISTS (SELECT 1 FROM chamado_anexos WHERE id = p_id)
    ELSE false
  END;
END
$$;
