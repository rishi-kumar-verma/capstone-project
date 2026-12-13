#!/bin/sh
# Runs once, when the data volume is empty (docker-entrypoint-initdb.d).
# Each service gets a login role and a schema of the same name that the role owns.
# PUBLIC loses its default rights, so one service cannot read another's schema.
set -eu

psql_admin() {
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" "$@"
}

psql_admin -v db="$POSTGRES_DB" <<'SQL'
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
SQL

create_service_schema() {
  role="$1"
  password="$2"
  if [ -z "$password" ]; then
    echo "init.sh: the password for role '$role' is empty; set it in deploy/podman/.env" >&2
    exit 1
  fi
  psql_admin -v role="$role" -v password="$password" -v db="$POSTGRES_DB" <<'SQL'
CREATE ROLE :"role" LOGIN PASSWORD :'password';
GRANT CONNECT ON DATABASE :"db" TO :"role";
CREATE SCHEMA :"role" AUTHORIZATION :"role";
ALTER ROLE :"role" SET search_path = :"role";
SQL
  echo "init.sh: created role and schema '$role'"
}

create_service_schema transactions "${TRANSACTIONS_DB_PASSWORD:-}"
create_service_schema compliance "${COMPLIANCE_DB_PASSWORD:-}"
create_service_schema partner "${PARTNER_DB_PASSWORD:-}"
create_service_schema commission "${COMMISSION_DB_PASSWORD:-}"
create_service_schema backoffice "${BACKOFFICE_DB_PASSWORD:-}"
create_service_schema property "${PROPERTY_DB_PASSWORD:-}"
