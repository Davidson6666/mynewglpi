-- The screens of the portal of a computer (docs/acesso-pelo-pc.md). Two reads, both SECURITY DEFINER and both tied to the machine of the
-- CURRENT user (app_maquina_do_usuario()): for any person they return nothing.

-- The names the team and the installer listed for this computer, to be picked when opening a ticket. Names and sector only: never the
-- e-mail of a person, never the link to an account.
CREATE FUNCTION pc_pessoas() RETURNS TABLE (id uuid, nome text, setor text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT p.id, p.nome, p.setor
  FROM maquina_pessoas p
  WHERE p.maquina_id = app_maquina_do_usuario()
  ORDER BY p.nome
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pc_pessoas() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pc_pessoas() TO glpi_app;
--> statement-breakpoint

-- Every ticket about this computer, whoever opened it (a person with an account, the team on the phone, or the computer itself), as a LINE:
-- number, title, situation and dates. Never the description, never a comment, never who opened it. `minha` says it was opened by this very
-- computer, and only those can be opened in full (the normal rule of visibility).
CREATE FUNCTION pc_chamados_da_maquina() RETURNS TABLE (
  id uuid, numero integer, codigo_cliente text, titulo text, status text, aberto_em timestamptz, resolvido_em timestamptz,
  prazo_confirmacao timestamptz, minha boolean
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT c.id, c.numero, cl.codigo_cliente, c.titulo, c.status::text, c.aberto_em, c.resolvido_em, c.prazo_confirmacao,
         coalesce(c.solicitante_id = app_usuario_id(), false) AS minha
  FROM chamados c
  JOIN clientes cl ON cl.id = c.cliente_id
  WHERE c.maquina_id = app_maquina_do_usuario()
  ORDER BY c.aberto_em DESC
  LIMIT 50
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pc_chamados_da_maquina() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pc_chamados_da_maquina() TO glpi_app;
