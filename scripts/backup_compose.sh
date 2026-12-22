#!/usr/bin/env bash
# Nightly logical backup for the single-VPS Docker Compose stack.
#
# Runs on the host as root (cron or manual). It reads
# infrastructure/docker/.env.prod, dumps the bundled postgres container with
# pg_dump (no database port has to be published), writes a SHA-256 checksum,
# optionally encrypts with age, optionally uploads to S3/R2, and applies
# local retention.
#
# Optional .env.prod settings:
#   BACKUP_DIR             local directory (default /var/backups/skulapp)
#   RETENTION_DAYS         local retention in days (default 14)
#   BACKUP_AGE_RECIPIENT   age public key; encrypts the dump before it is stored
#   BACKUP_S3              s3://bucket/prefix for an off-host copy
#   BACKUP_PING_URL        dead-man switch URL (success GET; failure GET /fail)
#
# Restore a dump with scripts/restore.sh against a maintenance URL, or drop
# it into scripts/verify_backup.sh to prove it restores.
set -Eeuo pipefail
# Cron starts with a minimal PATH; keep existing entries first so local tests
# can stub docker, and add the usual host install directories.
export PATH="${PATH}:/usr/local/sbin:/usr/local/bin:/usr/sbin:/sbin"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT/infrastructure/docker/.env.prod}"
COMPOSE_FILE="$ROOT/infrastructure/docker/docker-compose.prod.yml"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "backup_compose: missing $ENV_FILE" >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a

BACKUP_DIR="${BACKUP_DIR:-/var/backups/skulapp}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
POSTGRES_USER="${POSTGRES_USER:-skulapp_app}"
POSTGRES_DB="${POSTGRES_DB:-skulapp}"

ping_monitor() {
  local suffix="${1:-}"
  [[ -n "${BACKUP_PING_URL:-}" ]] || return 0
  curl -fsS -m 10 --retry 3 "${BACKUP_PING_URL%/}${suffix}" >/dev/null \
    || echo "warning: backup monitor ping failed" >&2
}

on_error() {
  local status=$?
  echo "backup_compose failed with status $status" >&2
  ping_monitor "/fail"
  exit "$status"
}
trap on_error ERR

mkdir -p "$BACKUP_DIR"
umask 077

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
plainfile="$BACKUP_DIR/skulapp-$timestamp.dump"
file="$plainfile"

compose=(docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE")

echo "backing up $POSTGRES_DB from the postgres container to $plainfile"
"${compose[@]}" exec -T \
  -e PGPASSWORD="${POSTGRES_PASSWORD:?POSTGRES_PASSWORD missing from $ENV_FILE}" \
  postgres pg_dump -U "$POSTGRES_USER" -h 127.0.0.1 -d "$POSTGRES_DB" \
  --format=custom --no-owner --no-privileges > "$plainfile"

if [[ -n "${BACKUP_AGE_RECIPIENT:-}" ]]; then
  command -v age >/dev/null || { echo "BACKUP_AGE_RECIPIENT is set but age is missing" >&2; exit 1; }
  age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" --output "$plainfile.age" "$plainfile"
  rm -f "$plainfile"
  file="$plainfile.age"
fi

sha256sum "$file" > "$file.sha256"

if [[ -n "${BACKUP_S3:-}" ]]; then
  command -v aws >/dev/null || { echo "BACKUP_S3 is set but aws CLI is missing" >&2; exit 1; }
  aws s3 cp "$file" "$BACKUP_S3/" --only-show-errors
  aws s3 cp "$file.sha256" "$BACKUP_S3/" --only-show-errors
fi

find "$BACKUP_DIR" -maxdepth 1 -name 'skulapp-*.dump' -mtime "+$RETENTION_DAYS" -print -delete
find "$BACKUP_DIR" -maxdepth 1 -name 'skulapp-*.dump.age' -mtime "+$RETENTION_DAYS" -print -delete
find "$BACKUP_DIR" -maxdepth 1 -name 'skulapp-*.dump.sha256' -mtime "+$RETENTION_DAYS" -print -delete
find "$BACKUP_DIR" -maxdepth 1 -name 'skulapp-*.dump.age.sha256' -mtime "+$RETENTION_DAYS" -print -delete

ping_monitor ""
echo "backup complete: $(du -h "$file" | cut -f1)"
