-- ==========================================================================================
-- The portal of a computer: WHY a link was refused (David, 2026-11-09). A shortcut at a customer showed "Este link venceu ou já foi
-- usado" and later worked, and the cause could not be told. The answer to the browser stays the same for every cause (nobody can probe
-- it); this READ-ONLY function lets the API write the real reason in its LOG, never in the answer. It changes nothing and returns
-- nothing secret: a reason word, the seconds, and the machine id.
-- ==========================================================================================
CREATE FUNCTION pc_motivo_da_recusa(p_link_hash text, p_dispositivo text) RETURNS TABLE (motivo text, segundos integer, maquina_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  l links_pc;
BEGIN
  SELECT * INTO l FROM links_pc WHERE token_hash = p_link_hash;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'desconhecido'::text, NULL::integer, NULL::uuid;
  ELSIF l.expira_em <= now() THEN
    RETURN QUERY SELECT 'vencido'::text, extract(epoch FROM now() - l.expira_em)::integer, l.maquina_id;
  ELSIF l.dispositivo_hash IS NOT NULL AND l.dispositivo_hash <> coalesce(p_dispositivo, '') THEN
    RETURN QUERY SELECT 'outro_navegador'::text, extract(epoch FROM now() - coalesce(l.usado_em, now()))::integer, l.maquina_id;
  ELSIF NOT EXISTS (SELECT 1 FROM usuarios WHERE usuarios.maquina_id = l.maquina_id AND usuarios.ativo) THEN
    RETURN QUERY SELECT 'acesso_desligado'::text, NULL::integer, l.maquina_id;
  ELSE
    RETURN QUERY SELECT 'indefinido'::text, NULL::integer, l.maquina_id;
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION pc_motivo_da_recusa(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pc_motivo_da_recusa(text, text) TO glpi_app;
