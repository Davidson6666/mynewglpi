ALTER TABLE "maquinas" ADD COLUMN "nome_do_agente" text;--> statement-breakpoint
-- ==========================================================================================
-- Deployment of computers that share a fingerprint (David, 2026-11-05). A disk image copied to many PCs without Sysprep gives them the
-- same MachineGuid, and often the same placeholder BIOS data, so their fingerprints are EQUAL. The old rule "same fingerprint in this
-- customer = same machine" swallowed the copies (ADM-3 never appeared) and, worse, REVOKED the agent of the machine that was already
-- there (ADM-1 went offline). The fingerprint cannot tell a copy from a reinstall, but the computer name can: the same fingerprint is
-- the same machine only when the computer reports the SAME name too. Another name is another machine, waiting for the team, and the
-- agent of the first one is left alone. A renamed computer that is installed again also enters with its NEW name (the old record stays
-- as it is, for the team to deactivate). The name compared is the one the computer reported (nome_do_agente), never the name the team
-- gave in the system; for machines made before this migration (NULL) the name they have is used.
-- ==========================================================================================

CREATE OR REPLACE FUNCTION agente_implantar(
  p_codigo_hash text, p_nome text, p_token_hash text, p_impressao text, p_versao text, p_ip inet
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

  INSERT INTO agentes (maquina_id, cliente_id, token_hash, impressao_hash, versao)
  VALUES (v_m.id, v_m.cliente_id, p_token_hash, p_impressao, p_versao);
  UPDATE maquinas SET status_agente = 'com_agente', ultimo_contato_em = now() WHERE id = v_m.id;
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
  VALUES (v_m.id, v_m.cliente_id, NULL, 'instalacao_agente', jsonb_build_object('versao', p_versao));
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, ip)
  VALUES (NULL, 'implantacao_maquina_registrada', 'maquinas', v_m.id, v_m.cliente_id, p_ip);
  RETURN CASE WHEN v_m.pendente_aprovacao THEN 'pendente' ELSE 'aprovada' END;
END
$$;
