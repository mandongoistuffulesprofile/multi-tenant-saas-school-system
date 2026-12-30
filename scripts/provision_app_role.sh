#!/usr/bin/env bash
# Provision the skulapp_app non-superuser application role.
#
# The RLS isolation tests and cmd/rlscheck must run as a role that is subject
# to row-level security. A superuser (or any BYPASSRLS role) makes every
# assertion pass without proving anything, so this script creates a plain
# login role that owns no objects and cannot bypass RLS.
#
# Run it AFTER applying migrations, as a database superuser/admin:
#
#   ADMIN_DATABASE_URL=postgres://postgres:...@localhost:5432/skulapp \
#   APP_DB_PASSWORD=... ./scripts/provision_app_role.sh
#
# It is idempotent: re-running it resets the password and re-applies grants.
set -euo pipefail

APP_DB_PASSWORD="${APP_DB_PASSWORD:-${POSTGRES_PASSWORD:-}}"
: "${APP_DB_PASSWORD:?APP_DB_PASSWORD (or POSTGRES_PASSWORD) is required}"

ADMIN_URL="${ADMIN_DATABASE_URL:-${DATABASE_URL:-}}"
if [ -z "$ADMIN_URL" ]; then
    PGHOST="${PGHOST:-localhost}"
    PGPORT="${PGPORT:-5432}"
    PGUSER="${PGUSER:-postgres}"
    PGDATABASE="${PGDATABASE:-${POSTGRES_DB:-skulapp}}"
    ADMIN_URL="postgres://${PGUSER}@${PGHOST}:${PGPORT}/${PGDATABASE}"
fi

DB_NAME="$(psql "$ADMIN_URL" -tAc 'SELECT current_database()')"
ROLE="skulapp_app"

echo "==> provisioning role '$ROLE' on database '$DB_NAME'"

psql "$ADMIN_URL" -v ON_ERROR_STOP=1 <<SQL
DO \$\$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${ROLE}') THEN
        CREATE ROLE ${ROLE} LOGIN PASSWORD '${APP_DB_PASSWORD}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    ELSE
        ALTER ROLE ${ROLE} WITH LOGIN PASSWORD '${APP_DB_PASSWORD}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
END
\$\$;

GRANT CONNECT ON DATABASE ${DB_NAME} TO ${ROLE};
GRANT USAGE ON SCHEMA public TO ${ROLE};
GRANT ALL ON ALL TABLES IN SCHEMA public TO ${ROLE};
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO ${ROLE};

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO ${ROLE};
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO ${ROLE};
SQL

echo "==> role '$ROLE' provisioned"
echo "    TEST_APP_DATABASE_URL=postgres://${ROLE}:${APP_DB_PASSWORD}@<host>:<port>/${DB_NAME}?sslmode=disable"