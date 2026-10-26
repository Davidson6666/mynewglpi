-- Stage 5, step 9, part 1 (docs/etapa-5.md "Passo 9"): the agent asks who it is, to make the desktop shortcut "Abrir chamado" that
-- opens the customer portal with THIS machine chosen. It gets only the id of its own machine (what the agent token already
-- identifies); nothing else, and nothing of any other machine. The answer for an unknown, revoked or cloned agent is the same as
-- everywhere else (NULL: the API answers 401).
CREATE FUNCTION agente_identidade(p_token_hash text, p_impressao text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
BEGIN
  IF a.id IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN a.maquina_id;
END
$$;

REVOKE ALL ON FUNCTION agente_identidade(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION agente_identidade(text, text) TO glpi_app;
