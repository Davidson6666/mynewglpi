#!/bin/sh
# Development only. Creates the two application roles and the dev/test databases.
#   glpi_owner: owns the schema, runs migrations. Never used by the running API.
#   glpi_app:   used by the API. Not superuser, no BYPASSRLS, not table owner,
#               so Row Level Security always applies to it.
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" <<SQL
CREATE ROLE glpi_owner LOGIN PASSWORD '${GLPI_OWNER_PASSWORD}' NOSUPERUSER NOCREATEROLE NOBYPASSRLS;
CREATE ROLE glpi_app LOGIN PASSWORD '${GLPI_APP_PASSWORD}' NOSUPERUSER NOCREATEROLE NOBYPASSRLS;
CREATE DATABASE glpi OWNER glpi_owner;
CREATE DATABASE glpi_test OWNER glpi_owner;
SQL

for db in glpi glpi_test; do
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" <<SQL
REVOKE ALL ON DATABASE $db FROM PUBLIC;
GRANT CONNECT ON DATABASE $db TO glpi_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO glpi_owner;
SQL
done
