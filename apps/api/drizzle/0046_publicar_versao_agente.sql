ALTER TYPE "public"."acao_auditoria" ADD VALUE 'agente_versao_publicada';--> statement-breakpoint
-- ==========================================================================================
-- Publishing a signed agent release from the administrator's screen (David, 2026-11-05). The publishing tool connects as the database
-- owner, and the Render database accepts no outside connection, so a release could never reach production. The API now checks the
-- Ed25519 signature against the public keys of AGENTE_CHAVES_PUBLICAS, the size and the SHA-256, and only then calls this function.
-- The application role still cannot write agente_versoes or agente_arquivos: only this function does, for an ADMINISTRATOR of the
-- team, and it repeats the size and the SHA-256 of the file it stores. Every agent checks the signature again with the keys inside its
-- own program, so a stolen administrator session cannot introduce a program. Publishing never makes a version the stable one.
-- Returns the id of the version; raises 'sem_permissao', 'arquivo_invalido' or 'versao_ja_publicada'.
-- ==========================================================================================

CREATE FUNCTION agente_versao_publicar(
  p_plataforma text, p_versao text, p_manifesto text, p_assinatura text, p_tamanho integer, p_sha256 text,
  p_emitido_em timestamptz, p_conteudo bytea
) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_quem text;
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('gerenciar_configuracoes') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_conteudo IS NULL OR octet_length(p_conteudo) <> p_tamanho OR encode(sha256(p_conteudo), 'hex') <> p_sha256 THEN
    RAISE EXCEPTION 'arquivo_invalido' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM agente_versoes WHERE plataforma = p_plataforma AND versao = p_versao) THEN
    RAISE EXCEPTION 'versao_ja_publicada' USING ERRCODE = '23505';
  END IF;
  SELECT nome || ' (' || id || ')' INTO v_quem FROM usuarios WHERE id = app_usuario_id();
  INSERT INTO agente_versoes (plataforma, versao, manifesto, assinatura, tamanho, sha256, emitido_em, publicado_por)
  VALUES (p_plataforma, p_versao, p_manifesto, p_assinatura, p_tamanho, p_sha256, p_emitido_em, coalesce(v_quem, 'sistema'))
  RETURNING id INTO v_id;
  INSERT INTO agente_arquivos (versao_id, conteudo) VALUES (v_id, p_conteudo);
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id)
  VALUES (app_usuario_id(), 'agente_versao_publicada', 'agente_versoes', v_id);
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION agente_versao_publicar(text, text, text, text, integer, text, timestamptz, bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION agente_versao_publicar(text, text, text, text, integer, text, timestamptz, bytea) TO glpi_app;
