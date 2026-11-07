-- ==========================================================================================
-- The Bling connection (David, 2026-11-07; docs/superpowers/specs/2026-11-07-ficha-do-cliente-design.md). One row: the access token and
-- the refresh token of the store's Bling account, kept ENCRYPTED by the application (AES-256-GCM, SEGREDOS_CHAVE). The application role
-- has NO privilege on the table: the tokens are read and written only by the functions below, for the team members who may use Bling.
-- Read only toward Bling: nothing of this ever writes to the Bling account.
-- ==========================================================================================
CREATE TABLE "bling_conexao" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"access_cifrado" text NOT NULL,
	"refresh_cifrado" text NOT NULL,
	"expira_em" timestamp with time zone NOT NULL,
	"conectado_por_id" uuid,
	"conectado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bling_conexao_uma_linha" CHECK ("bling_conexao"."id")
);
--> statement-breakpoint
ALTER TABLE "bling_conexao" ADD CONSTRAINT "bling_conexao_conectado_por_id_usuarios_id_fk" FOREIGN KEY ("conectado_por_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE bling_conexao ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- No policy and no grant: the application role cannot touch the table directly.

-- Who may use the connection: the team with the permission to register customers (to look a customer up) or to manage the settings (to connect).
CREATE FUNCTION bling_pode_usar() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$ SELECT app_eh_equipe() AND (app_tem_permissao('cadastrar_clientes') OR app_tem_permissao('gerenciar_configuracoes')) $$;--> statement-breakpoint

-- The tokens. `p_travar` holds the row until the end of the transaction, so two requests never renew the (rotating) refresh token at once.
CREATE FUNCTION bling_conexao_ler(p_travar boolean) RETURNS TABLE (access_cifrado text, refresh_cifrado text, expira_em timestamptz, conectado_em timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT bling_pode_usar() THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  IF p_travar THEN
    RETURN QUERY SELECT c.access_cifrado, c.refresh_cifrado, c.expira_em, c.conectado_em FROM bling_conexao c WHERE c.id FOR UPDATE;
  ELSE
    RETURN QUERY SELECT c.access_cifrado, c.refresh_cifrado, c.expira_em, c.conectado_em FROM bling_conexao c WHERE c.id;
  END IF;
END
$$;--> statement-breakpoint

-- Saves the tokens. `p_nova` is a new connection (a person authorized it now): only who manages the settings may do it, and it records who.
CREATE FUNCTION bling_conexao_gravar(p_access text, p_refresh text, p_expira timestamptz, p_nova boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT bling_pode_usar() OR (p_nova AND NOT app_tem_permissao('gerenciar_configuracoes')) THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  INSERT INTO bling_conexao (id, access_cifrado, refresh_cifrado, expira_em, conectado_por_id)
  VALUES (true, p_access, p_refresh, p_expira, app_usuario_id())
  ON CONFLICT (id) DO UPDATE SET
    access_cifrado = EXCLUDED.access_cifrado,
    refresh_cifrado = EXCLUDED.refresh_cifrado,
    expira_em = EXCLUDED.expira_em,
    atualizado_em = now(),
    conectado_por_id = CASE WHEN p_nova THEN EXCLUDED.conectado_por_id ELSE bling_conexao.conectado_por_id END,
    conectado_em = CASE WHEN p_nova THEN now() ELSE bling_conexao.conectado_em END;
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION bling_pode_usar(), bling_conexao_ler(boolean), bling_conexao_gravar(text, text, timestamptz, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION bling_pode_usar(), bling_conexao_ler(boolean), bling_conexao_gravar(text, text, timestamptz, boolean) TO glpi_app;
