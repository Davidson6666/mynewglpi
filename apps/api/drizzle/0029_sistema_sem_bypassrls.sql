-- Hosting on a managed PostgreSQL (Render, docs/hospedagem-render.md): the provider does not give a superuser, and only a superuser may
-- create a role with BYPASSRLS. So the scheduled jobs' role (glpi_sistema) must work WITHOUT it.
-- Same power as before, written down instead of a free pass: one explicit policy for each table and command that glpi_sistema is
-- granted in the earlier migrations (0008, 0011, 0018). The table privileges (GRANT) still decide WHAT it may do; these policies only
-- let it see the rows (all customers, because the jobs act on behalf of nobody). Nothing is added for glpi_app (policies are
-- "TO glpi_sistema"), so customer isolation of the application does not change. Where the role does have BYPASSRLS (local and AWS
-- databases made by init.sh) the policies are redundant and harmless.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'chamados', 'clientes', 'usuarios', 'usuario_perfis', 'perfis', 'perfil_permissoes', 'permissoes', 'usuario_permissoes',
    'politicas_sla', 'horarios_expediente', 'feriados', 'pausas', 'chamado_eventos', 'notificacoes', 'notificacao_envios',
    'preferencias_aviso', 'chamado_anexos'
  ] LOOP
    EXECUTE format('CREATE POLICY sistema_ler ON %I FOR SELECT TO glpi_sistema USING (true)', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['chamado_eventos', 'notificacoes', 'notificacao_envios'] LOOP
    EXECUTE format('CREATE POLICY sistema_inserir ON %I FOR INSERT TO glpi_sistema WITH CHECK (true)', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['chamados', 'notificacoes', 'chamado_anexos'] LOOP
    EXECUTE format('CREATE POLICY sistema_alterar ON %I FOR UPDATE TO glpi_sistema USING (true) WITH CHECK (true)', t);
  END LOOP;
END
$$;
