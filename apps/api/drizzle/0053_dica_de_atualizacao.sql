-- The heartbeat tells the agent when there is a stable version different from the one it runs (David, 2026-11-06: "a atualização do
-- agente não deveria ser mais rápida?"). The agent used to ask for an update only on its own timer (6 hours); now the answer of the
-- heartbeat carries the NUMBER of the stable version and the agent asks for the signed offer at once.
--
-- It is only a hint: this function returns nothing but the version number (never the manifest, the signature or the file), and only for
-- a known agent (the token and the fingerprint are checked by agente_resolver, like every agent function). The system still does not
-- compare versions and still offers only what an administrator marked as stable; the agent still verifies the signature and decides.
CREATE FUNCTION agente_dica_de_atualizacao(p_token_hash text, p_impressao text, p_plataforma text, p_versao_do_agente text)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
  v text;
BEGIN
  IF a.id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT av.versao INTO v
  FROM agente_distribuicao d JOIN agente_versoes av ON av.id = d.versao_estavel_id
  WHERE d.plataforma = p_plataforma;
  IF v IS NULL OR v = p_versao_do_agente THEN
    RETURN NULL;
  END IF;
  RETURN v;
END
$$;

REVOKE ALL ON FUNCTION agente_dica_de_atualizacao(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION agente_dica_de_atualizacao(text, text, text, text) TO glpi_app;
