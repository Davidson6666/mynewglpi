#!/bin/sh
# Runs ONCE, when the database volume is created (docs/hospedagem.md). Same three roles as development, but only the real database:
#   glpi_owner   owns the schema, runs the migrations. Never used by the running API.
#   glpi_app     used by the API. Not superuser, no BYPASSRLS, not table owner: Row Level Security always applies to it.
#   glpi_sistema used only by the scheduled jobs (NO BYPASSRLS: explicit policies of migration 0029, minimal grants given by the migrations).
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" <<SQL
CREATE ROLE glpi_owner LOGIN PASSWORD '${GLPI_OWNER_PASSWORD}' NOSUPERUSER NOCREATEROLE NOBYPASSRLS;
CREATE ROLE glpi_app LOGIN PASSWORD '${GLPI_APP_PASSWORD}' NOSUPERUSER NOCREATEROLE NOBYPASSRLS;
CREATE ROLE glpi_sistema LOGIN PASSWORD '${GLPI_SISTEMA_PASSWORD}' NOSUPERUSER NOCREATEROLE NOBYPASSRLS;
CREATE DATABASE glpi OWNER glpi_owner;
SQL

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname glpi <<SQL
REVOKE ALL ON DATABASE glpi FROM PUBLIC;
GRANT CONNECT ON DATABASE glpi TO glpi_app, glpi_sistema;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO glpi_owner;
SQL
