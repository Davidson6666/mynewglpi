-- ==========================================================================================
-- The legacy agent (David, 2026-11-06): a separate, inventory-only agent for Windows 7 SP1 and Server 2008 R2, in 32 and 64 bits.
-- It is built with an older Go and must never receive the update of the regular agent, nor the regular agent the legacy one.
--  - Two new platforms: windows-legado-amd64 and windows-legado-386 (agente_versoes and agente_distribuicao).
--  - agentes.plataforma: the platform the agent said it has when it enrolled (the default is the regular one, so every agent that
--    already exists, and every agent that does not send the field, stays exactly as it is).
--  - The update functions now compare the platform asked with the platform stored for that agent: another platform gets the same
--    answer as "nothing to offer" / "not found". The heartbeat hint no longer takes the platform from the caller; it uses the stored one.
-- No history table is touched.
-- ==========================================================================================

ALTER TABLE agentes ADD COLUMN plataforma text NOT NULL DEFAULT 'windows-amd64';
ALTER TABLE agentes ADD CONSTRAINT agentes_plataforma
  CHECK (plataforma in ('windows-amd64', 'windows-legado-amd64', 'windows-legado-386'));
ALTER TABLE agente_versoes DROP CONSTRAINT agente_versoes_plataforma;
ALTER TABLE agente_versoes ADD CONSTRAINT agente_versoes_plataforma
  CHECK (plataforma in ('windows-amd64', 'windows-legado-amd64', 'windows-legado-386'));
ALTER TABLE agente_distribuicao DROP CONSTRAINT agente_distribuicao_plataforma;
ALTER TABLE agente_distribuicao ADD CONSTRAINT agente_distribuicao_plataforma
  CHECK (plataforma in ('windows-amd64', 'windows-legado-amd64', 'windows-legado-386'));

-- The columns the application role may read (the token hash and the fingerprint stay out of reach, as before).
GRANT SELECT (plataforma) ON agentes TO glpi_app;

-- ---------- Enrollment and deployment: the agent says its platform ----------
DROP FUNCTION agente_registrar(text, text, text, text, inet);
DROP FUNCTION agente_implantar(text, text, text, text, text, inet);

CREATE FUNCTION agente_registrar(
  p_codigo_hash text, p_token_hash text, p_impressao text, p_versao text, p_ip inet,
  p_plataforma text DEFAULT 'windows-amd64'
) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  c codigos_registro;
  v_antigo agentes;
BEGIN
  DELETE FROM tentativas_registro WHERE ocorrida_em < now() - interval '1 day';
  IF (SELECT count(*) FROM tentativas_registro
      WHERE ip = p_ip AND ocorrida_em > now() - interval '15 minutes') >= 5 THEN
    RETURN 'bloqueado';
  END IF;

  SELECT cr.* INTO c
  FROM codigos_registro cr
  JOIN maquinas m ON m.id = cr.maquina_id AND m.ativo
  WHERE cr.codigo_hash = p_codigo_hash
    AND cr.usado_em IS NULL AND cr.revogado_em IS NULL AND cr.expira_em > now()
  FOR UPDATE OF cr;
  IF NOT FOUND THEN
    INSERT INTO tentativas_registro (ip) VALUES (p_ip);
    RETURN 'invalido';
  END IF;

  UPDATE codigos_registro SET usado_em = now() WHERE id = c.id;

  SELECT * INTO v_antigo FROM agentes WHERE maquina_id = c.maquina_id AND revogado_em IS NULL;
  IF FOUND THEN
    UPDATE agentes SET revogado_em = now(), motivo_revogacao = 'substituido' WHERE id = v_antigo.id;
    INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
    VALUES (c.maquina_id, c.cliente_id, NULL, 'revogacao_agente', jsonb_build_object('motivo', 'substituido'));
  END IF;

  INSERT INTO agentes (maquina_id, cliente_id, token_hash, impressao_hash, versao, plataforma)
  VALUES (c.maquina_id, c.cliente_id, p_token_hash, p_impressao, p_versao, p_plataforma);
  UPDATE maquinas SET status_agente = 'com_agente', ultimo_contato_em = now() WHERE id = c.maquina_id;
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
  VALUES (c.maquina_id, c.cliente_id, NULL, 'instalacao_agente', jsonb_build_object('versao', p_versao));
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, ip)
  VALUES (NULL, 'agente_registrado', 'maquinas', c.maquina_id, c.cliente_id, p_ip);
  RETURN 'ok';
END
$$;

CREATE FUNCTION agente_implantar(
  p_codigo_hash text, p_nome text, p_token_hash text, p_impressao text, p_versao text, p_ip inet,
  p_plataforma text DEFAULT 'windows-amd64'
) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  c codigos_implantacao;
  v_m maquinas;
  v_antigo agentes;
  v_nome text;
BEGIN
  DELETE FROM tentativas_registro WHERE ocorrida_em < now() - interval '1 day';
  IF (SELECT count(*) FROM tentativas_registro
      WHERE ip = p_ip AND ocorrida_em > now() - interval '15 minutes') >= 5 THEN
    RETURN 'bloqueado';
  END IF;

  SELECT ci.* INTO c
  FROM codigos_implantacao ci
  JOIN clientes cl ON cl.id = ci.cliente_id AND cl.ativo
  JOIN unidades un ON un.id = ci.unidade_id AND un.ativo
  WHERE ci.codigo_hash = p_codigo_hash AND ci.revogado_em IS NULL AND ci.expira_em > now()
  FOR UPDATE OF ci;
  IF NOT FOUND THEN
    INSERT INTO tentativas_registro (ip) VALUES (p_ip);
    RETURN 'invalido';
  END IF;

  v_nome := left(btrim(regexp_replace(coalesce(p_nome, ''), '[[:cntrl:]]', '', 'g')), 120);
  IF v_nome = '' THEN
    v_nome := 'Computador sem nome';
  END IF;

  -- The same computer (same fingerprint AND same computer name) already registered in this customer: reuse its machine.
  SELECT m.* INTO v_m
  FROM agentes a JOIN maquinas m ON m.id = a.maquina_id
  WHERE a.cliente_id = c.cliente_id AND a.impressao_hash = p_impressao AND m.ativo
    AND lower(coalesce(m.nome_do_agente, m.nome)) = lower(v_nome)
  ORDER BY a.registrado_em DESC LIMIT 1;

  IF FOUND THEN
    SELECT * INTO v_antigo FROM agentes WHERE maquina_id = v_m.id AND revogado_em IS NULL;
    IF FOUND THEN
      UPDATE agentes SET revogado_em = now(), motivo_revogacao = 'substituido' WHERE id = v_antigo.id;
      INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
      VALUES (v_m.id, v_m.cliente_id, NULL, 'revogacao_agente', jsonb_build_object('motivo', 'substituido'));
    END IF;
    IF v_m.nome_do_agente IS NULL THEN
      UPDATE maquinas SET nome_do_agente = v_nome WHERE id = v_m.id;
    END IF;
  ELSE
    IF c.usadas >= c.limite THEN
      RETURN 'limite';
    END IF;
    INSERT INTO maquinas (cliente_id, unidade_id, nome, nome_do_agente, pendente_aprovacao)
    VALUES (c.cliente_id, c.unidade_id, v_nome, v_nome, true) RETURNING * INTO v_m;
    UPDATE codigos_implantacao SET usadas = usadas + 1 WHERE id = c.id;
  END IF;

  INSERT INTO agentes (maquina_id, cliente_id, token_hash, impressao_hash, versao, plataforma)
  VALUES (v_m.id, v_m.cliente_id, p_token_hash, p_impressao, p_versao, p_plataforma);
  UPDATE maquinas SET status_agente = 'com_agente', ultimo_contato_em = now() WHERE id = v_m.id;
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
  VALUES (v_m.id, v_m.cliente_id, NULL, 'instalacao_agente', jsonb_build_object('versao', p_versao));
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, ip)
  VALUES (NULL, 'implantacao_maquina_registrada', 'maquinas', v_m.id, v_m.cliente_id, p_ip);
  RETURN CASE WHEN v_m.pendente_aprovacao THEN 'pendente' ELSE 'aprovada' END;
END
$$;

REVOKE ALL ON FUNCTION agente_registrar(text, text, text, text, inet, text),
  agente_implantar(text, text, text, text, text, inet, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION agente_registrar(text, text, text, text, inet, text),
  agente_implantar(text, text, text, text, text, inet, text) TO glpi_app;

-- ---------- The update functions follow the platform stored for the agent ----------
CREATE OR REPLACE FUNCTION agente_atualizacao_oferta(p_token_hash text, p_impressao text, p_plataforma text)
RETURNS TABLE (estado text, manifesto text, assinatura text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
  v agente_versoes;
BEGIN
  IF a.id IS NULL THEN
    RETURN QUERY SELECT 'nao_autorizado'::text, NULL::text, NULL::text;
    RETURN;
  END IF;
  -- Another platform than the one of this agent: nothing to offer (never the file of a different build).
  IF p_plataforma IS DISTINCT FROM a.plataforma THEN
    RETURN QUERY SELECT 'nenhuma'::text, NULL::text, NULL::text;
    RETURN;
  END IF;
  SELECT av.* INTO v
  FROM agente_distribuicao d JOIN agente_versoes av ON av.id = d.versao_estavel_id
  WHERE d.plataforma = p_plataforma;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'nenhuma'::text, NULL::text, NULL::text;
    RETURN;
  END IF;
  RETURN QUERY SELECT 'oferta'::text, v.manifesto, v.assinatura;
END
$$;

CREATE OR REPLACE FUNCTION agente_atualizacao_arquivo(p_token_hash text, p_impressao text, p_plataforma text, p_versao text)
RETURNS TABLE (estado text, conteudo bytea)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a agentes := agente_resolver(p_token_hash, p_impressao);
  v_conteudo bytea;
BEGIN
  IF a.id IS NULL THEN
    RETURN QUERY SELECT 'nao_autorizado'::text, NULL::bytea;
    RETURN;
  END IF;
  IF p_plataforma IS DISTINCT FROM a.plataforma THEN
    RETURN QUERY SELECT 'nao_encontrado'::text, NULL::bytea;
    RETURN;
  END IF;
  SELECT ar.conteudo INTO v_conteudo
  FROM agente_distribuicao d
  JOIN agente_versoes av ON av.id = d.versao_estavel_id AND av.versao = p_versao
  JOIN agente_arquivos ar ON ar.versao_id = av.id
  WHERE d.plataforma = p_plataforma;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'nao_encontrado'::text, NULL::bytea;
    RETURN;
  END IF;
  RETURN QUERY SELECT 'ok'::text, v_conteudo;
END
$$;

-- ---------- The heartbeat hint: the platform is the one stored for the agent ----------
DROP FUNCTION agente_dica_de_atualizacao(text, text, text, text);
CREATE FUNCTION agente_dica_de_atualizacao(p_token_hash text, p_impressao text, p_versao_do_agente text)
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
  WHERE d.plataforma = a.plataforma;
  IF v IS NULL OR v = p_versao_do_agente THEN
    RETURN NULL;
  END IF;
  RETURN v;
END
$$;

REVOKE ALL ON FUNCTION agente_dica_de_atualizacao(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION agente_dica_de_atualizacao(text, text, text) TO glpi_app;
