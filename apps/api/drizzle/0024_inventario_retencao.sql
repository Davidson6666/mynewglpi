-- Stage 5, step 3, item 6 (retention of the inventory; rules approved by David on 2026-10-23).
-- inventario_snapshot is a history table: the application role has no DELETE on it and this migration gives
-- it none. The ONLY way to remove a row is the function inventario_retencao() below, which runs with the owner's
-- rights; glpi_sistema (the scheduled job) and glpi_app (an administrator, by hand) may only EXECUTE it.
--  - It keeps the LATEST snapshot of every machine, whatever its age, and removes the older ones that were
--    received before the period, in batches (a bounded number of batches per run, the rest on the next run).
--  - It never touches eventos_maquina (the machine history) nor any other table.
--  - Every run writes ONE audit row 'retencao_executada' with the total removed, the period and the origin,
--    and nothing of the inventory.
--  - 'agendada' (the job) only runs for glpi_sistema, and at most once every 23 hours; 'manual' only for an
--    administrator (gerenciar_configuracoes), whenever asked.
--  - MINIMUM PERIOD: 30 days, outside a test database. It exists BECAUSE of the agent's delivery window: the agent
--    may deliver an inventory up to 8 days late (its offline queue lives 7 days) with the SAME send key, and
--    removing a snapshot sooner than that could let a late delivery store it again. Whether the database is a
--    test one is read from ambiente_do_banco, which only the owner can write (a session setting could be
--    changed by the application, so it is not used for this).

ALTER TYPE "public"."acao_auditoria" ADD VALUE 'retencao_executada';--> statement-breakpoint
CREATE TABLE "ambiente_do_banco" (
	"chave" text PRIMARY KEY NOT NULL,
	"valor" text NOT NULL,
	CONSTRAINT "ambiente_do_banco_valores" CHECK ("ambiente_do_banco"."chave" = 'ambiente' and "ambiente_do_banco"."valor" in ('producao', 'teste'))
);--> statement-breakpoint

-- ---------- Which environment this database is: 'producao' unless the test setup says 'teste' ----------
INSERT INTO "ambiente_do_banco" ("chave", "valor") VALUES ('ambiente', 'producao');--> statement-breakpoint
REVOKE ALL ON TABLE "ambiente_do_banco" FROM PUBLIC, glpi_app, glpi_sistema;--> statement-breakpoint

-- ---------- The audit details accept the three new keys, and only as numbers / the two origins ----------
CREATE OR REPLACE FUNCTION public.auditoria_detalhes_validos(d jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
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
        'campo', 'maquina_id', 'chamado_id', 'recurso', 'recurso_id',
        'total_removido', 'prazo_dias', 'origem'
      )
    ) THEN false
    WHEN d ? 'alteracoes' AND jsonb_typeof(d -> 'alteracoes') <> 'array' THEN false
    WHEN d ? 'total_removido' AND jsonb_typeof(d -> 'total_removido') <> 'number' THEN false
    WHEN d ? 'prazo_dias' AND jsonb_typeof(d -> 'prazo_dias') <> 'number' THEN false
    WHEN d ? 'origem' AND (jsonb_typeof(d -> 'origem') <> 'string' OR d ->> 'origem' NOT IN ('agendada', 'manual')) THEN false
    WHEN d ? 'alteracoes' AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(d -> 'alteracoes') e
      WHERE e ->> 'campo' IN ('anydesk_id', 'observacoes_internas')
        AND (e ? 'antes' OR e ? 'depois')
    ) THEN false
    ELSE true
  END
$$;

-- ---------- The retention function: the only way to remove an inventory snapshot ----------
CREATE FUNCTION inventario_retencao(
  p_prazo_dias integer, p_origem text, p_lote integer DEFAULT 500, p_max_lotes integer DEFAULT 100
) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_total integer := 0;
  v_n integer;
  v_lote integer := 0;
  v_ambiente text := coalesce((SELECT valor FROM ambiente_do_banco WHERE chave = 'ambiente'), 'producao');
BEGIN
  IF p_prazo_dias IS NULL OR p_prazo_dias < 1 OR p_prazo_dias > 36500
     OR p_lote IS NULL OR p_lote < 1 OR p_lote > 10000
     OR p_max_lotes IS NULL OR p_max_lotes < 1 OR p_max_lotes > 1000
     OR p_origem IS NULL OR p_origem NOT IN ('agendada', 'manual') THEN
    RAISE EXCEPTION 'retencao_parametro_invalido' USING ERRCODE = '22023';
  END IF;
  -- The minimum period (see the header): only a database marked as 'teste' accepts less than 30 days.
  IF v_ambiente <> 'teste' AND p_prazo_dias < 30 THEN
    RAISE EXCEPTION 'retencao_prazo_minimo' USING ERRCODE = '22023';
  END IF;

  IF p_origem = 'agendada' THEN
    -- The scheduled job: only the system role, and not more than once every 23 hours.
    IF session_user <> 'glpi_sistema' THEN
      RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (
      SELECT 1 FROM auditoria
      WHERE acao = 'retencao_executada' AND detalhes ->> 'origem' = 'agendada'
        AND ocorrido_em > now() - interval '23 hours'
    ) THEN
      RETURN NULL;
    END IF;
  ELSE
    -- By hand: only an administrator (the permission to manage the settings).
    IF NOT app_eh_equipe() OR NOT app_tem_permissao('gerenciar_configuracoes') THEN
      RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
    END IF;
  END IF;

  LOOP
    WITH vencidos AS (
      SELECT s.id FROM inventario_snapshot s
      WHERE s.recebido_em < now() - make_interval(days => p_prazo_dias)
        -- the latest snapshot of the machine always stays
        AND EXISTS (
          SELECT 1 FROM inventario_snapshot n
          WHERE n.maquina_id = s.maquina_id AND (n.recebido_em, n.id) > (s.recebido_em, s.id)
        )
      ORDER BY s.recebido_em, s.id
      LIMIT p_lote
      FOR UPDATE OF s SKIP LOCKED
    ), apagados AS (
      DELETE FROM inventario_snapshot WHERE id IN (SELECT id FROM vencidos) RETURNING 1
    )
    SELECT count(*)::integer INTO v_n FROM apagados;
    v_total := v_total + v_n;
    v_lote := v_lote + 1;
    EXIT WHEN v_n < p_lote OR v_lote >= p_max_lotes;
  END LOOP;

  INSERT INTO auditoria (usuario_id, acao, entidade, detalhes)
  VALUES (app_usuario_id(), 'retencao_executada', 'inventario_snapshot',
    jsonb_build_object('total_removido', v_total, 'prazo_dias', p_prazo_dias, 'origem', p_origem));
  RETURN v_total;
END
$$;

-- ---------- Who can call what ----------
REVOKE ALL ON FUNCTION inventario_retencao(integer, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION inventario_retencao(integer, text, integer, integer) TO glpi_app, glpi_sistema;
