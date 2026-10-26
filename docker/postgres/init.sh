#!/bin/sh
# Development only. Creates the two application roles and the dev/test databases.
#   glpi_owner: owns the schema, runs migrations. Never used by the running API.
#   glpi_app:   used by the API. Not superuser, no BYPASSRLS, not table owner,
#               so Row Level Security always applies to it.
#   glpi_sistema: used only by the scheduled jobs (SLA alerts, auto-close, notification
#               retries), which act on behalf of nobody. NO BYPASSRLS (a managed database gives no superuser): it reads
#               every customer's rows through explicit policies (migration 0029), within the minimal grants.
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" <<SQL
CREATE ROLE glpi_owner LOGIN PASSWORD '${GLPI_OWNER_PASSWORD}' NOSUPERUSER NOCREATEROLE NOBYPASSRLS;
CREATE ROLE glpi_app LOGIN PASSWORD '${GLPI_APP_PASSWORD}' NOSUPERUSER NOCREATEROLE NOBYPASSRLS;
CREATE ROLE glpi_sistema LOGIN PASSWORD '${GLPI_SISTEMA_PASSWORD}' NOSUPERUSER NOCREATEROLE NOBYPASSRLS;
CREATE DATABASE glpi OWNER glpi_owner;
CREATE DATABASE glpi_test OWNER glpi_owner;
SQL

for db in glpi glpi_test; do
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" <<SQL
REVOKE ALL ON DATABASE $db FROM PUBLIC;
GRANT CONNECT ON DATABASE $db TO glpi_app, glpi_sistema;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO glpi_owner;
SQL
done
