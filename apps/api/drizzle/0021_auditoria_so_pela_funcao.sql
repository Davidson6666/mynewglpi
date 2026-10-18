-- David, 2026-10-18 (step 14): the customer manager must not read the audit table at all.
-- "The customer manager does not see IPs" has to hold by construction, not only because no route
-- reads the table. Whoever needs audit data of the own customer goes through portal_acessos(),
-- which returns only what is allowed (no IP, no store-team action, no LGPD request).
-- Since this migration, no policy of the audit table lets a customer user read a single row.
-- (A test keeps it that way: it lists the policies of the table and tries to read it as a manager.)
DROP POLICY IF EXISTS auditoria_gestor_ler ON auditoria;
