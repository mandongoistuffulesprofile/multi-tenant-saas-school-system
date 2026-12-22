#!/usr/bin/env bash
# Restore a dump into a scratch database and prove it contains the baseline.
#
#   DATABASE_URL=postgres://... ./scripts/verify_backup.sh /var/backups/skulapp/x.dump
#
# Requires CREATEDB. The scratch database is dropped afterwards.
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
# Restore needs CREATE DATABASE and session-level SET, so use a direct URL:
# prefer the admin URL, then DATABASE_URL_UNPOOLED, then DATABASE_URL.
if [[ -n "${ADMIN_DATABASE_URL:-}" ]]; then
  DATABASE_URL="$ADMIN_DATABASE_URL"
elif [[ -n "${DATABASE_URL_UNPOOLED:-}" ]]; then
  DATABASE_URL="$DATABASE_URL_UNPOOLED"
fi
if [[ "$DATABASE_URL" == *-pooler.* || "$DATABASE_URL" == *pgbouncer=true* || "$DATABASE_URL" == *pool_mode=transaction* ]]; then
  echo "verify_backup failed: URL points at a pooled endpoint; set ADMIN_DATABASE_URL or DATABASE_URL_UNPOOLED to the direct connection string" >&2
  exit 1
fi
[[ $# -eq 1 ]] || { echo "usage: $0 <backup.dump>" >&2; exit 1; }
file="$1"
[[ -f "$file" ]] || { echo "no such file: $file" >&2; exit 1; }

scratch="skulapp_restore_$(date +%s)"
base="${DATABASE_URL%/*}"
query="${DATABASE_URL#*\?}"
scratch_url="$base/$scratch"
[[ "$query" != "$DATABASE_URL" ]] && scratch_url="$scratch_url?$query"

cleanup() {
  psql "$DATABASE_URL" -q -c "DROP DATABASE IF EXISTS \"$scratch\"" >/dev/null 2>&1 || true
}
trap cleanup EXIT

psql "$DATABASE_URL" -q -c "CREATE DATABASE \"$scratch\""
pg_restore --dbname="$scratch_url" --no-owner --no-privileges --exit-on-error "$file"

tables="$(psql "$scratch_url" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'")"
migrations="$(psql "$scratch_url" -tAc "SELECT count(*) FROM schema_migrations" 2>/dev/null || echo 0)"

echo "restored tables=$tables migrations=$migrations"
[[ "$tables" -ge 100 ]] || { echo "restore check failed: expected >=100 tables" >&2; exit 1; }

# The tenant isolation policy must exist after a restore.
policies="$(psql "$scratch_url" -tAc "SELECT count(*) FROM pg_policies WHERE schemaname='public'")"
echo "policies=$policies"
[[ "$policies" -ge 50 ]] || { echo "restore check failed: RLS policies missing" >&2; exit 1; }

# Data, not just schema: a dump that restores the tables but not the rows is
# still a data-loss event. These counts are reported so a drill can be compared
# with the source database.
for table in schools learners invoices ledger_accounts; do
  count="$(psql "$scratch_url" -tAc "SELECT count(*) FROM $table" 2>/dev/null || echo "error")"
  echo "$table=$count"
done

echo "backup verified"
