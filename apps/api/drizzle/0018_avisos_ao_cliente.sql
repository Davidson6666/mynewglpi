ALTER TYPE "public"."status_notificacao" ADD VALUE 'cancelada';--> statement-breakpoint
CREATE TABLE "preferencias_aviso" (
	"usuario_id" uuid PRIMARY KEY NOT NULL,
	"email_status" boolean DEFAULT true NOT NULL,
	"email_resposta" boolean DEFAULT true NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notificacoes" ADD COLUMN "detalhe" text;--> statement-breakpoint
ALTER TABLE "preferencias_aviso" ADD CONSTRAINT "preferencias_aviso_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;

-- ==========================================================================================
-- Step 11: notices to the customer (portal bell and e-mail). docs/etapa-4.md, "Regras do passo 11".
-- ==========================================================================================

-- ---------- Preferences: a customer user reads and changes only their own row ----------
ALTER TABLE preferencias_aviso ENABLE ROW LEVEL SECURITY;
CREATE POLICY preferencias_aviso_ler ON preferencias_aviso FOR SELECT
  USING (usuario_id = app_usuario_id());
CREATE POLICY preferencias_aviso_criar ON preferencias_aviso FOR INSERT
  WITH CHECK (usuario_id = app_usuario_id() AND app_eh_cliente());
CREATE POLICY preferencias_aviso_alterar ON preferencias_aviso FOR UPDATE
  USING (usuario_id = app_usuario_id() AND app_eh_cliente())
  WITH CHECK (usuario_id = app_usuario_id() AND app_eh_cliente());
GRANT SELECT, INSERT, UPDATE ON preferencias_aviso TO glpi_app;
GRANT SELECT ON preferencias_aviso TO glpi_sistema;

-- ---------- The application may only mark a notice as read ----------
-- Before, glpi_app could update any column of the notices it could see (its own). The bell
-- adds customers as readers, so the privilege is narrowed to the read mark.
REVOKE UPDATE ON notificacoes FROM glpi_app;
GRANT UPDATE (lida_em) ON notificacoes TO glpi_app;

-- ---------- Who is told: written by the database so no path can skip or widen it ----------
-- Two facts, both caused by the team (or the system): a status change (including the automatic
-- close) and a PUBLIC reply. Nothing the customer does notifies the customer. Recipients: the
-- requester and the requesters of every ticket this one continues, only while they are active
-- customer users of that customer, with the unit still released (a ticket without a unit:
-- only those people anyway) and with the ver_chamados permission. The customer manager is not
-- a recipient of colleagues' tickets. Panel notice always; e-mail notice only when the person's
-- preference allows (no row = everything on). The notice carries the new status code only.
CREATE FUNCTION chamado_avisar_cliente() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_tipo tipo_notificacao;
  v_cat text;
  v_detalhe text;
  v_autor_tipo text;
  c chamados%ROWTYPE;
  r record;
  v_email boolean;
BEGIN
  IF NEW.tipo = 'status_alterado' THEN
    v_tipo := 'status_alterado';
    v_cat := 'status';
    v_detalhe := NEW.dados ->> 'para';
  ELSIF NEW.tipo = 'comentario' AND coalesce(NEW.dados ->> 'interno', 'true') = 'false' THEN
    v_tipo := 'comentario';
    v_cat := 'resposta';
    v_detalhe := NULL;
  ELSE
    RETURN NEW;
  END IF;

  IF NEW.autor_id IS NOT NULL THEN
    SELECT tipo::text INTO v_autor_tipo FROM usuarios WHERE id = NEW.autor_id;
    IF v_autor_tipo IS DISTINCT FROM 'equipe' THEN
      RETURN NEW;
    END IF;
  END IF;

  SELECT * INTO c FROM chamados WHERE id = NEW.chamado_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  FOR r IN
    SELECT u.id
    FROM usuarios u
    WHERE u.ativo
      AND u.tipo = 'cliente'
      AND (
        u.id = c.solicitante_id
        OR u.id IN (SELECT app_solicitantes_da_cadeia(c.chamado_origem_id))
      )
      AND EXISTS (
        SELECT 1 FROM usuario_cliente uc
        WHERE uc.usuario_id = u.id AND uc.cliente_id = c.cliente_id
      )
      AND (
        c.unidade_id IS NULL
        OR EXISTS (
          SELECT 1 FROM usuario_cliente_unidades x
          WHERE x.usuario_id = u.id AND x.cliente_id = c.cliente_id AND x.unidade_id = c.unidade_id
        )
      )
      AND (
        EXISTS (
          SELECT 1 FROM usuario_perfis up
          JOIN perfil_permissoes pp ON pp.perfil_id = up.perfil_id
          JOIN permissoes pm ON pm.id = pp.permissao_id
          WHERE up.usuario_id = u.id AND pm.codigo = 'ver_chamados'
        )
        OR EXISTS (
          SELECT 1 FROM usuario_permissoes x JOIN permissoes pm ON pm.id = x.permissao_id
          WHERE x.usuario_id = u.id AND pm.codigo = 'ver_chamados' AND x.concedida
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM usuario_permissoes x JOIN permissoes pm ON pm.id = x.permissao_id
        WHERE x.usuario_id = u.id AND pm.codigo = 'ver_chamados' AND NOT x.concedida
      )
  LOOP
    INSERT INTO notificacoes (destinatario_id, cliente_id, canal, tipo, referencia_id, status, enviada_em, detalhe)
    VALUES (r.id, c.cliente_id, 'painel', v_tipo, c.id, 'enviada', now(), v_detalhe);

    SELECT CASE v_cat WHEN 'status' THEN p.email_status ELSE p.email_resposta END
      INTO v_email FROM preferencias_aviso p WHERE p.usuario_id = r.id;
    IF coalesce(v_email, true) THEN
      INSERT INTO notificacoes (destinatario_id, cliente_id, canal, tipo, referencia_id, status, proxima_tentativa_em, detalhe)
      VALUES (r.id, c.cliente_id, 'email', v_tipo, c.id, 'pendente', now(), v_detalhe);
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION chamado_avisar_cliente() FROM PUBLIC;

CREATE TRIGGER chamado_eventos_avisar_cliente
AFTER INSERT ON chamado_eventos
FOR EACH ROW EXECUTE FUNCTION chamado_avisar_cliente();
