-- ==========================================================================================
-- Batch of Windows tweaks and packages (docs/superpowers/specs/2026-12-04-lote-de-ajustes-design.md; plan 2026-12-04-lote-de-ajustes.md).
-- A package is a named, ordered list of tweaks of the catalog. A batch launches a list of tweaks on up to 100 machines of ONE customer;
-- the server keeps the queue and runs one action per machine at a time (parts 2 and 3 of this file).
--   * Every table here is changed ONLY by the functions below (the application role can read, never write); every change is audited.
--   * Permission to change: aplicar_ajustes (admin and manager). To read: ver_maquinas, and only customers of the user's portfolio.
-- No permission is created or changed. No history table changes.
-- ==========================================================================================
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'lote_ajustes_lancado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'lote_ajustes_cancelado';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'pacote_ajustes_salvo';--> statement-breakpoint
ALTER TYPE "public"."acao_auditoria" ADD VALUE 'pacote_ajustes_apagado';--> statement-breakpoint

CREATE TABLE "pacotes_de_ajustes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  -- null = a general package, useful to every customer.
  "cliente_id" uuid,
  "nome" text NOT NULL,
  "criado_por_id" uuid NOT NULL,
  "criado_em" timestamp with time zone DEFAULT now() NOT NULL,
  "alterado_em" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "pacotes_de_ajustes_cliente_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id"),
  CONSTRAINT "pacotes_de_ajustes_usuario_fk" FOREIGN KEY ("criado_por_id") REFERENCES "public"."usuarios"("id"),
  CONSTRAINT "pacotes_de_ajustes_nome" CHECK (char_length("nome") BETWEEN 1 AND 80 AND "nome" = btrim("nome"))
);--> statement-breakpoint
CREATE INDEX "pacotes_de_ajustes_cliente_idx" ON "pacotes_de_ajustes" USING btree ("cliente_id");--> statement-breakpoint

CREATE TABLE "pacote_ajustes_itens" (
  "pacote_id" uuid NOT NULL,
  "ajuste_id" text NOT NULL,
  "posicao" integer NOT NULL,
  CONSTRAINT "pacote_ajustes_itens_pkey" PRIMARY KEY ("pacote_id", "ajuste_id"),
  CONSTRAINT "pacote_ajustes_itens_posicao_unica" UNIQUE ("pacote_id", "posicao"),
  CONSTRAINT "pacote_ajustes_itens_pacote_fk" FOREIGN KEY ("pacote_id") REFERENCES "public"."pacotes_de_ajustes"("id") ON DELETE CASCADE,
  CONSTRAINT "pacote_ajustes_itens_ajuste_fk" FOREIGN KEY ("ajuste_id") REFERENCES "public"."ajustes_catalogo"("id"),
  CONSTRAINT "pacote_ajustes_itens_posicao" CHECK ("posicao" BETWEEN 1 AND 30)
);--> statement-breakpoint

ALTER TABLE pacotes_de_ajustes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE pacote_ajustes_itens ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY pacotes_de_ajustes_ler ON pacotes_de_ajustes FOR SELECT
  USING (app_eh_equipe() AND app_tem_permissao('ver_maquinas')
         AND (cliente_id IS NULL OR cliente_id IN (SELECT app_clientes_visiveis())));--> statement-breakpoint
CREATE POLICY pacote_ajustes_itens_ler ON pacote_ajustes_itens FOR SELECT
  USING (EXISTS (SELECT 1 FROM pacotes_de_ajustes p WHERE p.id = pacote_id));--> statement-breakpoint
GRANT SELECT ON pacotes_de_ajustes, pacote_ajustes_itens TO glpi_app;--> statement-breakpoint

-- ---------- Save (create when p_id is null; editing replaces the whole list) ----------
CREATE FUNCTION pacote_ajustes_salvar(p_id uuid, p_cliente uuid, p_nome text, p_ajustes jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_nome text := btrim(coalesce(p_nome, ''));
  v_id uuid := p_id;
  v_total integer;
  v_distintos integer;
  v_validos integer;
BEGIN
  IF NOT (app_eh_equipe() AND app_tem_permissao('aplicar_ajustes')) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_cliente IS NOT NULL AND p_cliente NOT IN (SELECT app_clientes_visiveis()) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_nome) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'pacote_invalido' USING ERRCODE = '22023';
  END IF;
  IF p_ajustes IS NULL OR jsonb_typeof(p_ajustes) <> 'array' THEN
    RAISE EXCEPTION 'pacote_invalido' USING ERRCODE = '22023';
  END IF;
  v_total := jsonb_array_length(p_ajustes);
  IF v_total NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'pacote_invalido' USING ERRCODE = '22023';
  END IF;
  SELECT count(DISTINCT x), count(*) FILTER (WHERE EXISTS (SELECT 1 FROM ajustes_catalogo c WHERE c.id = x))
    INTO v_distintos, v_validos
  FROM jsonb_array_elements_text(p_ajustes) AS x;
  IF v_distintos <> v_total THEN
    RAISE EXCEPTION 'pacote_invalido' USING ERRCODE = '22023';
  END IF;
  IF v_validos <> v_total THEN
    RAISE EXCEPTION 'ajuste_fora_do_catalogo' USING ERRCODE = '22023';
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO pacotes_de_ajustes (cliente_id, nome, criado_por_id) VALUES (p_cliente, v_nome, app_usuario_id()) RETURNING id INTO v_id;
  ELSE
    -- The row is visible only if it is general or of a customer the user sees (RLS of the owner is bypassed here, so check it by hand).
    PERFORM 1 FROM pacotes_de_ajustes WHERE id = v_id AND (cliente_id IS NULL OR cliente_id IN (SELECT app_clientes_visiveis())) FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'pacote_inexistente' USING ERRCODE = '22023';
    END IF;
    UPDATE pacotes_de_ajustes SET cliente_id = p_cliente, nome = v_nome, alterado_em = now() WHERE id = v_id;
    DELETE FROM pacote_ajustes_itens WHERE pacote_id = v_id;
  END IF;
  INSERT INTO pacote_ajustes_itens (pacote_id, ajuste_id, posicao)
  SELECT v_id, x, o FROM jsonb_array_elements_text(p_ajustes) WITH ORDINALITY AS t(x, o);
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, detalhes)
  VALUES (app_usuario_id(), 'pacote_ajustes_salvo', 'pacotes_de_ajustes', v_id, p_cliente,
    jsonb_build_object('recurso', v_nome || ' (' || v_total || ' ajustes)'));
  RETURN v_id;
END
$$;--> statement-breakpoint

CREATE FUNCTION pacote_ajustes_apagar(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  p pacotes_de_ajustes;
BEGIN
  IF NOT (app_eh_equipe() AND app_tem_permissao('aplicar_ajustes')) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO p FROM pacotes_de_ajustes
  WHERE id = p_id AND (cliente_id IS NULL OR cliente_id IN (SELECT app_clientes_visiveis())) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'pacote_inexistente' USING ERRCODE = '22023';
  END IF;
  DELETE FROM pacotes_de_ajustes WHERE id = p.id;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, detalhes)
  VALUES (app_usuario_id(), 'pacote_ajustes_apagado', 'pacotes_de_ajustes', p.id, p.cliente_id, jsonb_build_object('recurso', p.nome));
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION pacote_ajustes_salvar(uuid, uuid, text, jsonb), pacote_ajustes_apagar(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pacote_ajustes_salvar(uuid, uuid, text, jsonb), pacote_ajustes_apagar(uuid) TO glpi_app;

-- ==========================================================================================
-- Part 2: the batch (lote). One batch = one customer, one action (apply or undo), an ordered copy of the tweaks, up to 100 machines.
-- A machine can be in ONE active batch at a time (unique partial index). Machines that cannot take the batch are "pulada" with a fixed
-- reason, decided at launch; the queue (part 3) decides the same reasons again when an action is refused before the first tweak.
-- ==========================================================================================
CREATE TABLE "lotes_de_ajustes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "cliente_id" uuid NOT NULL,
  "acao" text NOT NULL,
  -- A copy of the list made at launch: editing or deleting the package later never changes a batch.
  "ajustes" text[] NOT NULL,
  "estado" text DEFAULT 'na_fila' NOT NULL,
  "criado_por_id" uuid NOT NULL,
  "criado_em" timestamp with time zone DEFAULT now() NOT NULL,
  "encerrado_em" timestamp with time zone,
  CONSTRAINT "lotes_de_ajustes_cliente_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id"),
  CONSTRAINT "lotes_de_ajustes_usuario_fk" FOREIGN KEY ("criado_por_id") REFERENCES "public"."usuarios"("id"),
  CONSTRAINT "lotes_de_ajustes_acao" CHECK ("acao" IN ('aplicar', 'desfazer')),
  CONSTRAINT "lotes_de_ajustes_estado" CHECK ("estado" IN ('na_fila', 'em_andamento', 'concluido', 'cancelado')),
  CONSTRAINT "lotes_de_ajustes_ajustes" CHECK (cardinality("ajustes") BETWEEN 1 AND 30)
);--> statement-breakpoint
CREATE INDEX "lotes_de_ajustes_cliente_idx" ON "lotes_de_ajustes" USING btree ("cliente_id", "criado_em");--> statement-breakpoint

CREATE TABLE "lote_ajustes_maquinas" (
  "lote_id" uuid NOT NULL,
  "maquina_id" uuid NOT NULL,
  "cliente_id" uuid NOT NULL,
  "estado" text DEFAULT 'na_fila' NOT NULL,
  "motivo_pulo" text,
  -- The short code a failure ended with (for example the code the agent answered with), never free text.
  "motivo_falha" text,
  "ajuste_atual" text,
  "posicao_atual" integer DEFAULT 0 NOT NULL,
  "acao_atual_id" uuid,
  "atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "lote_ajustes_maquinas_pkey" PRIMARY KEY ("lote_id", "maquina_id"),
  CONSTRAINT "lote_ajustes_maquinas_lote_fk" FOREIGN KEY ("lote_id") REFERENCES "public"."lotes_de_ajustes"("id"),
  CONSTRAINT "lote_ajustes_maquinas_maquina_fk" FOREIGN KEY ("maquina_id", "cliente_id") REFERENCES "public"."maquinas"("id", "cliente_id"),
  CONSTRAINT "lote_ajustes_maquinas_acao_fk" FOREIGN KEY ("acao_atual_id") REFERENCES "public"."acoes_remotas"("id"),
  CONSTRAINT "lote_ajustes_maquinas_estado" CHECK ("estado" IN ('na_fila', 'em_andamento', 'concluida', 'falhou', 'pulada', 'cancelada')),
  CONSTRAINT "lote_ajustes_maquinas_motivo_pulo" CHECK ("motivo_pulo" IS NULL OR "motivo_pulo" IN
    ('offline', 'acoes_desligadas', 'agente_legado', 'desativada_ou_aguardando', 'ja_em_lote', 'limite_de_acoes', 'sem_permissao')),
  CONSTRAINT "lote_ajustes_maquinas_pulo_so_pulada" CHECK (("estado" = 'pulada') = ("motivo_pulo" IS NOT NULL)),
  CONSTRAINT "lote_ajustes_maquinas_motivo_falha" CHECK ("motivo_falha" IS NULL OR "motivo_falha" ~ '^[a-z_]{1,30}$')
);--> statement-breakpoint
-- The block per machine: a machine is in at most ONE active batch.
CREATE UNIQUE INDEX "lote_ajustes_maquinas_ativa" ON "lote_ajustes_maquinas" USING btree ("maquina_id") WHERE "estado" IN ('na_fila', 'em_andamento');--> statement-breakpoint
CREATE INDEX "lote_ajustes_maquinas_cliente_idx" ON "lote_ajustes_maquinas" USING btree ("cliente_id");--> statement-breakpoint

ALTER TABLE "acoes_remotas" ADD COLUMN "lote_id" uuid;--> statement-breakpoint
ALTER TABLE "acoes_remotas" ADD CONSTRAINT "acoes_remotas_lote_fk" FOREIGN KEY ("lote_id") REFERENCES "public"."lotes_de_ajustes"("id");--> statement-breakpoint
GRANT SELECT ("lote_id") ON acoes_remotas TO glpi_app;--> statement-breakpoint

ALTER TABLE lotes_de_ajustes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE lote_ajustes_maquinas ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY lotes_de_ajustes_ler ON lotes_de_ajustes FOR SELECT
  USING (app_eh_equipe() AND app_tem_permissao('ver_maquinas') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
CREATE POLICY lote_ajustes_maquinas_ler ON lote_ajustes_maquinas FOR SELECT
  USING (app_eh_equipe() AND app_tem_permissao('ver_maquinas') AND cliente_id IN (SELECT app_clientes_visiveis()));--> statement-breakpoint
GRANT SELECT ON lotes_de_ajustes, lote_ajustes_maquinas TO glpi_app;--> statement-breakpoint

-- ---------- Launch ----------
CREATE FUNCTION lote_ajustes_lancar(p_cliente uuid, p_acao text, p_ajustes text[], p_maquinas uuid[]) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_total integer := coalesce(cardinality(p_maquinas), 0);
  v_n_ajustes integer := coalesce(cardinality(p_ajustes), 0);
  v_entram integer;
  c clientes;
  m record;
  v_pulo text;
BEGIN
  IF NOT (app_eh_equipe() AND app_tem_permissao('aplicar_ajustes')) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_cliente IS NULL OR p_cliente NOT IN (SELECT app_clientes_visiveis()) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_acao IS NULL OR p_acao NOT IN ('aplicar', 'desfazer') OR v_n_ajustes NOT BETWEEN 1 AND 30 OR v_total NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'lote_invalido' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(p_ajustes) AS x) <> v_n_ajustes OR (SELECT count(DISTINCT x) FROM unnest(p_maquinas) AS x) <> v_total THEN
    RAISE EXCEPTION 'lote_invalido' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM unnest(p_ajustes) AS x WHERE EXISTS (SELECT 1 FROM ajustes_catalogo ac WHERE ac.id = x)) <> v_n_ajustes THEN
    RAISE EXCEPTION 'ajuste_fora_do_catalogo' USING ERRCODE = '22023';
  END IF;
  -- Every machine must be of this customer (a machine of another customer, or one the user cannot see, is refused as a whole).
  IF (SELECT count(*) FROM maquinas WHERE id = ANY (p_maquinas) AND cliente_id = p_cliente) <> v_total THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM clientes WHERE id = p_cliente;

  INSERT INTO lotes_de_ajustes (cliente_id, acao, ajustes, criado_por_id) VALUES (p_cliente, p_acao, p_ajustes, app_usuario_id()) RETURNING id INTO v_id;
  FOR m IN
    SELECT mq.*, x.o FROM maquinas mq JOIN unnest(p_maquinas) WITH ORDINALITY AS x(id, o) ON x.id = mq.id ORDER BY x.o FOR UPDATE OF mq
  LOOP
    v_pulo := CASE
      WHEN EXISTS (SELECT 1 FROM lote_ajustes_maquinas lm WHERE lm.maquina_id = m.id AND lm.estado IN ('na_fila', 'em_andamento')) THEN 'ja_em_lote'
      WHEN NOT c.acoes_remotas_ativas THEN 'acoes_desligadas'
      WHEN NOT m.ativo OR m.pendente_aprovacao THEN 'desativada_ou_aguardando'
      WHEN EXISTS (SELECT 1 FROM agentes WHERE maquina_id = m.id AND revogado_em IS NULL AND plataforma LIKE 'windows-legado-%') THEN 'agente_legado'
      WHEN m.status_agente <> 'com_agente' OR m.ultimo_contato_em IS NULL OR m.ultimo_contato_em < now() - interval '15 minutes'
           OR NOT EXISTS (SELECT 1 FROM agentes WHERE maquina_id = m.id AND revogado_em IS NULL) THEN 'offline'
      ELSE NULL
    END;
    INSERT INTO lote_ajustes_maquinas (lote_id, maquina_id, cliente_id, estado, motivo_pulo)
    VALUES (v_id, m.id, p_cliente, CASE WHEN v_pulo IS NULL THEN 'na_fila' ELSE 'pulada' END, v_pulo);
  END LOOP;
  SELECT count(*) INTO v_entram FROM lote_ajustes_maquinas WHERE lote_id = v_id AND estado = 'na_fila';
  IF v_entram = 0 THEN
    UPDATE lotes_de_ajustes SET estado = 'concluido', encerrado_em = now() WHERE id = v_id;
  END IF;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, detalhes)
  VALUES (app_usuario_id(), 'lote_ajustes_lancado', 'lotes_de_ajustes', v_id, p_cliente,
    jsonb_build_object('recurso', p_acao || ': ' || v_n_ajustes || ' ajustes, ' || v_entram || ' de ' || v_total || ' máquinas'));
  RETURN v_id;
END
$$;--> statement-breakpoint

-- ---------- Cancel: the queue stops; an action already asked of the agent follows its own deadline ----------
CREATE FUNCTION lote_ajustes_cancelar(p_lote uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  l lotes_de_ajustes;
BEGIN
  IF NOT (app_eh_equipe() AND app_tem_permissao('aplicar_ajustes')) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO l FROM lotes_de_ajustes WHERE id = p_lote AND cliente_id IN (SELECT app_clientes_visiveis()) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'lote_inexistente' USING ERRCODE = '22023';
  END IF;
  IF l.estado NOT IN ('na_fila', 'em_andamento') THEN
    RAISE EXCEPTION 'lote_estado_invalido' USING ERRCODE = '22023';
  END IF;
  UPDATE lote_ajustes_maquinas SET estado = 'cancelada', atualizado_em = now() WHERE lote_id = l.id AND estado IN ('na_fila', 'em_andamento');
  UPDATE lotes_de_ajustes SET estado = 'cancelado', encerrado_em = now() WHERE id = l.id;
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id, detalhes)
  VALUES (app_usuario_id(), 'lote_ajustes_cancelado', 'lotes_de_ajustes', l.id, l.cliente_id, jsonb_build_object('recurso', l.acao || ': ' || cardinality(l.ajustes) || ' ajustes'));
END
$$;--> statement-breakpoint

-- ---------- Redo: a new batch with the machines that were skipped or failed ----------
CREATE FUNCTION lote_ajustes_refazer(p_lote uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  l lotes_de_ajustes;
  v_maquinas uuid[];
BEGIN
  IF NOT (app_eh_equipe() AND app_tem_permissao('aplicar_ajustes')) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO l FROM lotes_de_ajustes WHERE id = p_lote AND cliente_id IN (SELECT app_clientes_visiveis());
  IF NOT FOUND THEN
    RAISE EXCEPTION 'lote_inexistente' USING ERRCODE = '22023';
  END IF;
  SELECT array_agg(maquina_id ORDER BY maquina_id) INTO v_maquinas FROM lote_ajustes_maquinas WHERE lote_id = l.id AND estado IN ('pulada', 'falhou');
  IF v_maquinas IS NULL THEN
    RAISE EXCEPTION 'nada_a_refazer' USING ERRCODE = '22023';
  END IF;
  RETURN lote_ajustes_lancar(l.cliente_id, l.acao, l.ajustes, v_maquinas);
END
$$;--> statement-breakpoint

-- ---------- The request function now knows the batch: it counts once in the limit of 20 per hour ----------
DROP FUNCTION acao_remota_pedir(uuid, text, integer, text, boolean, boolean, text, uuid, text);--> statement-breakpoint
CREATE FUNCTION acao_remota_pedir(
  p_maquina uuid, p_acao text, p_prazo integer,
  p_nome_novo text DEFAULT NULL, p_reiniciar_depois boolean DEFAULT false, p_atualizar_nome boolean DEFAULT false,
  p_alvo text DEFAULT NULL, p_imagem uuid DEFAULT NULL, p_estilo text DEFAULT NULL,
  -- Only the batch queue passes this (see lote_ajustes_avancar): the batch counts ONCE per machine in the limit of 20 actions per hour.
  p_lote uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  m maquinas;
  c clientes;
  v_id uuid;
  v_prazo integer;
  v_inventario jsonb;
  v_alvo text := nullif(btrim(p_alvo), '');
  v_com_alvo boolean := p_acao IN ('servico_parar', 'servico_iniciar', 'servico_reiniciar', 'programa_desinstalar');
  -- The tweaks (2026-11-19): the target is the id of a tweak of the catalog, not a name from the inventory.
  v_ajuste boolean := p_acao IN ('ajuste_aplicar', 'ajuste_desfazer');
BEGIN
  IF NOT app_eh_equipe() OR NOT app_tem_permissao('executar_acoes_remotas') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  -- Applying or undoing a tweak changes Windows: admin and manager only (David, 2026-11-19). Reading the state is for the team that runs actions.
  IF v_ajuste AND NOT app_tem_permissao('aplicar_ajustes') THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM maquinas WHERE id = p_maquina AND cliente_id IN (SELECT app_clientes_visiveis()) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_acao NOT IN ('impressora_reiniciar', 'impressora_limpar_fila', 'rede_limpar_dns', 'rede_renovar_ip', 'limpar_temporarios', 'reiniciar', 'gerar_nfo',
                    'renomear_computador', 'correcao_rapida', 'correcao_profunda', 'rede_redefinir', 'windows_update_buscar',
                    'servico_parar', 'servico_iniciar', 'servico_reiniciar', 'programa_desinstalar', 'medir_temperatura',
                    'papel_de_parede_aplicar', 'papel_de_parede_ler', 'ajuste_aplicar', 'ajuste_desfazer', 'ajuste_ler') THEN
    RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
  END IF;
  IF p_acao = 'reiniciar' THEN
    v_prazo := coalesce(p_prazo, 300);
    IF v_prazo <> 0 AND v_prazo NOT BETWEEN 60 AND 1800 THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF p_acao = 'renomear_computador' THEN
    IF p_nome_novo IS NULL OR p_nome_novo !~ '^(?=.{1,15}$)(?!\d+$)[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?$' THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
    IF coalesce(p_reiniciar_depois, false) THEN
      v_prazo := coalesce(p_prazo, 300);
      IF v_prazo <> 0 AND v_prazo NOT BETWEEN 60 AND 1800 THEN
        RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
      END IF;
    END IF;
  ELSIF p_nome_novo IS NOT NULL OR coalesce(p_reiniciar_depois, false) OR coalesce(p_atualizar_nome, false) THEN
    RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
  END IF;
  IF v_ajuste THEN
    IF v_alvo IS NULL OR NOT EXISTS (SELECT 1 FROM ajustes_catalogo WHERE id = v_alvo) THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
  ELSIF v_com_alvo THEN
    IF v_alvo IS NULL THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
    IF p_acao = 'programa_desinstalar' THEN
      IF char_length(v_alvo) > 200 OR v_alvo ~ '[\u0001-\u001f\u007f-\u009f]' THEN
        RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
      END IF;
    ELSIF v_alvo !~ '^[A-Za-z0-9_.-]{1,80}$' THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
  ELSIF p_alvo IS NOT NULL THEN
    RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
  END IF;
  IF p_acao = 'papel_de_parede_aplicar' THEN
    IF p_imagem IS NULL OR p_estilo IS NULL OR p_estilo NOT IN ('preencher', 'ajustar', 'esticar', 'lado_a_lado', 'centralizar') THEN
      RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM papeis_de_parede WHERE id = p_imagem AND cliente_id = m.cliente_id) THEN
      RAISE EXCEPTION 'imagem_de_outro_cliente';
    END IF;
  ELSIF p_imagem IS NOT NULL OR p_estilo IS NOT NULL THEN
    RAISE EXCEPTION 'acao_invalida' USING ERRCODE = '22023';
  END IF;
  -- A batch id is only accepted for a tweak action on a machine that is waiting in that batch, launched by this very user.
  IF p_lote IS NOT NULL AND (NOT v_ajuste OR NOT EXISTS (
       SELECT 1 FROM lote_ajustes_maquinas lm JOIN lotes_de_ajustes l ON l.id = lm.lote_id
       WHERE lm.lote_id = p_lote AND lm.maquina_id = m.id AND l.criado_por_id = app_usuario_id()
         AND lm.estado IN ('na_fila', 'em_andamento'))) THEN
    RAISE EXCEPTION 'lote_invalido' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO c FROM clientes WHERE id = m.cliente_id;
  IF NOT c.acoes_remotas_ativas THEN
    RAISE EXCEPTION 'acoes_desligadas';
  END IF;
  IF NOT m.ativo OR m.pendente_aprovacao THEN
    RAISE EXCEPTION 'maquina_indisponivel';
  END IF;
  IF EXISTS (SELECT 1 FROM agentes WHERE maquina_id = m.id AND revogado_em IS NULL AND plataforma LIKE 'windows-legado-%') THEN
    RAISE EXCEPTION 'agente_legado';
  END IF;
  IF m.status_agente <> 'com_agente' OR m.ultimo_contato_em IS NULL OR m.ultimo_contato_em < now() - interval '15 minutes'
     OR NOT EXISTS (SELECT 1 FROM agentes WHERE maquina_id = m.id AND revogado_em IS NULL) THEN
    RAISE EXCEPTION 'maquina_offline';
  END IF;
  IF v_com_alvo THEN
    SELECT s.dados INTO v_inventario FROM inventario_snapshot s
      JOIN agentes ag ON ag.id = s.agente_id AND ag.revogado_em IS NULL
      WHERE s.maquina_id = m.id ORDER BY s.recebido_em DESC, s.id DESC LIMIT 1;
    IF v_inventario IS NULL OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(coalesce(v_inventario -> (CASE WHEN p_acao = 'programa_desinstalar' THEN 'software' ELSE 'servicos' END), '[]'::jsonb)) x
      WHERE x ->> 'nome' = v_alvo
    ) THEN
      RAISE EXCEPTION 'alvo_fora_do_inventario';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM acoes_remotas WHERE maquina_id = m.id AND concluida_em IS NULL
             AND pedida_em > now() - (CASE WHEN acao = 'correcao_profunda' THEN interval '75 minutes'
                                             WHEN acao IN ('ajuste_aplicar', 'ajuste_desfazer') THEN interval '35 minutes'
                                             ELSE interval '15 minutes' END)
             AND (entregue_em IS NOT NULL OR expira_em > now())) THEN
    RAISE EXCEPTION 'acao_em_andamento';
  END IF;
  -- 20 per hour per machine; a batch counts once (its first action), and its later actions are never refused by this limit.
  IF (p_lote IS NULL OR NOT EXISTS (SELECT 1 FROM acoes_remotas WHERE maquina_id = m.id AND lote_id = p_lote))
     AND (SELECT count(*) FILTER (WHERE lote_id IS NULL) + count(DISTINCT lote_id)
          FROM acoes_remotas WHERE maquina_id = m.id AND pedida_em > now() - interval '1 hour') >= 20 THEN
    RAISE EXCEPTION 'muitas_acoes';
  END IF;
  INSERT INTO acoes_remotas (cliente_id, maquina_id, acao, prazo_segundos, pedida_por_id, expira_em,
                             nome_novo, reiniciar_depois, atualizar_nome_sistema, alvo, imagem_id, estilo, lote_id)
  VALUES (m.cliente_id, m.id, p_acao, v_prazo, app_usuario_id(), now() + interval '10 minutes',
          CASE WHEN p_acao = 'renomear_computador' THEN p_nome_novo END,
          p_acao = 'renomear_computador' AND coalesce(p_reiniciar_depois, false),
          p_acao = 'renomear_computador' AND coalesce(p_atualizar_nome, false),
          CASE WHEN v_com_alvo OR v_ajuste THEN v_alvo END,
          CASE WHEN p_acao = 'papel_de_parede_aplicar' THEN p_imagem END,
          CASE WHEN p_acao = 'papel_de_parede_aplicar' THEN p_estilo END, p_lote)
  RETURNING id INTO v_id;
  INSERT INTO eventos_maquina (maquina_id, cliente_id, autor_id, tipo, dados_novos)
  VALUES (m.id, m.cliente_id, app_usuario_id(), 'acao_remota_pedida',
          jsonb_strip_nulls(jsonb_build_object('acao', p_acao, 'id', v_id,
            'nomeNovo', CASE WHEN p_acao = 'renomear_computador' THEN p_nome_novo END,
            'alvo', CASE WHEN v_com_alvo OR v_ajuste THEN v_alvo END,
            'imagemId', CASE WHEN p_acao = 'papel_de_parede_aplicar' THEN p_imagem END,
            'estilo', CASE WHEN p_acao = 'papel_de_parede_aplicar' THEN p_estilo END)));
  INSERT INTO auditoria (usuario_id, acao, entidade, entidade_id, cliente_id)
  VALUES (app_usuario_id(), 'acao_remota_pedida', 'maquinas', m.id, m.cliente_id);
  RETURN v_id;
END
$$;;--> statement-breakpoint
REVOKE ALL ON FUNCTION acao_remota_pedir(uuid, text, integer, text, boolean, boolean, text, uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION acao_remota_pedir(uuid, text, integer, text, boolean, boolean, text, uuid, text, uuid) TO glpi_app;--> statement-breakpoint

REVOKE ALL ON FUNCTION lote_ajustes_lancar(uuid, text, text[], uuid[]), lote_ajustes_cancelar(uuid), lote_ajustes_refazer(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION lote_ajustes_lancar(uuid, text, text[], uuid[]), lote_ajustes_cancelar(uuid), lote_ajustes_refazer(uuid) TO glpi_app;--> statement-breakpoint

-- ==========================================================================================
-- Part 3: the queue. Called once a minute by the scheduled jobs (glpi_sistema only). For every machine that needs work (up to 100 per call):
--   * no action yet: ask the first tweak; a refusal now leaves the machine "pulada" with the reason (never asked anything yet);
--   * the last action answered "concluida": ask the next tweak, or finish the machine when the list is over; a refusal now makes it "falhou";
--   * the last action failed or was refused by the agent: the machine is "falhou" (the others go on);
--   * the last action was never answered (delivered more than 35 minutes ago, or never delivered and past its deadline): "falhou/sem_resposta";
--   * another action of the machine is still in progress: wait, change nothing.
-- It asks the actions as the user who launched the batch (set_config of app.usuario_id), through the SAME function as the single button
-- (acao_remota_pedir), so permission, portfolio, offline, remote actions switched off and the limit of 20 per hour are checked again each time.
-- It can act only on rows of the batch tables, which a user created under their own permission.
-- ==========================================================================================
CREATE FUNCTION lote_ajustes_avancar() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  c_pendente_max constant interval := interval '35 minutes';
  r record;
  v_acao acoes_remotas;
  v_prox integer;
  v_novo uuid;
  v_erro text;
  v_codigo text;
  v_n integer := 0;
BEGIN
  FOR r IN
    SELECT lm.lote_id, lm.maquina_id, lm.acao_atual_id, lm.posicao_atual, l.ajustes, l.acao, l.criado_por_id
    FROM lote_ajustes_maquinas lm
    JOIN lotes_de_ajustes l ON l.id = lm.lote_id
    LEFT JOIN acoes_remotas ar ON ar.id = lm.acao_atual_id
    WHERE lm.estado IN ('na_fila', 'em_andamento') AND l.estado IN ('na_fila', 'em_andamento')
      AND (lm.acao_atual_id IS NULL OR ar.concluida_em IS NOT NULL
           OR (ar.entregue_em IS NULL AND ar.expira_em < now()) OR ar.entregue_em < now() - c_pendente_max)
    ORDER BY lm.atualizado_em, lm.maquina_id
    LIMIT 100
    FOR UPDATE OF lm SKIP LOCKED
  LOOP
    IF r.acao_atual_id IS NULL THEN
      v_prox := 1;
    ELSE
      SELECT * INTO v_acao FROM acoes_remotas WHERE id = r.acao_atual_id;
      IF v_acao.concluida_em IS NULL THEN
        UPDATE lote_ajustes_maquinas SET estado = 'falhou', motivo_falha = 'sem_resposta', atualizado_em = now()
        WHERE lote_id = r.lote_id AND maquina_id = r.maquina_id;
        v_n := v_n + 1;
        CONTINUE;
      ELSIF v_acao.resultado <> 'concluida' THEN
        UPDATE lote_ajustes_maquinas SET estado = 'falhou', motivo_falha = coalesce(v_acao.codigo_resultado, v_acao.resultado), atualizado_em = now()
        WHERE lote_id = r.lote_id AND maquina_id = r.maquina_id;
        v_n := v_n + 1;
        CONTINUE;
      END IF;
      v_prox := r.posicao_atual + 1;
      IF v_prox > cardinality(r.ajustes) THEN
        UPDATE lote_ajustes_maquinas SET estado = 'concluida', atualizado_em = now() WHERE lote_id = r.lote_id AND maquina_id = r.maquina_id;
        v_n := v_n + 1;
        CONTINUE;
      END IF;
    END IF;

    PERFORM set_config('app.usuario_id', r.criado_por_id::text, true);
    v_novo := NULL;
    v_erro := NULL;
    BEGIN
      v_novo := acao_remota_pedir(r.maquina_id, CASE r.acao WHEN 'aplicar' THEN 'ajuste_aplicar' ELSE 'ajuste_desfazer' END,
                                  NULL, NULL, false, false, r.ajustes[v_prox], NULL, NULL, r.lote_id);
    EXCEPTION WHEN OTHERS THEN
      v_erro := SQLERRM;
    END;

    IF v_erro IS NULL THEN
      UPDATE lote_ajustes_maquinas
      SET estado = 'em_andamento', posicao_atual = v_prox, ajuste_atual = r.ajustes[v_prox], acao_atual_id = v_novo, atualizado_em = now()
      WHERE lote_id = r.lote_id AND maquina_id = r.maquina_id;
      v_n := v_n + 1;
    ELSIF v_erro = 'acao_em_andamento' THEN
      -- Another action of the machine is still running: try again on the next minute (and let the other machines go first).
      UPDATE lote_ajustes_maquinas SET atualizado_em = now() WHERE lote_id = r.lote_id AND maquina_id = r.maquina_id;
    ELSIF v_prox = 1 THEN
      -- Nothing was asked of this machine yet: it is left out with the reason, as at launch.
      v_codigo := CASE v_erro
        WHEN 'maquina_offline' THEN 'offline'
        WHEN 'acoes_desligadas' THEN 'acoes_desligadas'
        WHEN 'agente_legado' THEN 'agente_legado'
        WHEN 'maquina_indisponivel' THEN 'desativada_ou_aguardando'
        WHEN 'muitas_acoes' THEN 'limite_de_acoes'
        WHEN 'sem_permissao' THEN 'sem_permissao'
        ELSE NULL
      END;
      IF v_codigo IS NOT NULL THEN
        UPDATE lote_ajustes_maquinas SET estado = 'pulada', motivo_pulo = v_codigo, atualizado_em = now() WHERE lote_id = r.lote_id AND maquina_id = r.maquina_id;
      ELSE
        UPDATE lote_ajustes_maquinas SET estado = 'falhou', motivo_falha = 'erro_ao_pedir', atualizado_em = now() WHERE lote_id = r.lote_id AND maquina_id = r.maquina_id;
      END IF;
      v_n := v_n + 1;
    ELSE
      UPDATE lote_ajustes_maquinas
      SET estado = 'falhou', motivo_falha = CASE WHEN v_erro ~ '^[a-z_]{1,30}$' THEN v_erro ELSE 'erro_ao_pedir' END, atualizado_em = now()
      WHERE lote_id = r.lote_id AND maquina_id = r.maquina_id;
      v_n := v_n + 1;
    END IF;
  END LOOP;

  UPDATE lotes_de_ajustes l SET estado = 'em_andamento'
  WHERE l.estado = 'na_fila' AND EXISTS (SELECT 1 FROM lote_ajustes_maquinas lm WHERE lm.lote_id = l.id AND lm.estado = 'em_andamento');
  UPDATE lotes_de_ajustes l SET estado = 'concluido', encerrado_em = now()
  WHERE l.estado IN ('na_fila', 'em_andamento')
    AND NOT EXISTS (SELECT 1 FROM lote_ajustes_maquinas lm WHERE lm.lote_id = l.id AND lm.estado IN ('na_fila', 'em_andamento'));
  RETURN v_n;
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION lote_ajustes_avancar() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION lote_ajustes_avancar() TO glpi_sistema;
