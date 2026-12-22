#!/usr/bin/env bash
# Nightly logical backup with integrity check, optional encryption and
# retention, plus an optional dead-man ping.
#
#   DATABASE_URL=postgres://... BACKUP_DIR=/var/backups/skulapp ./scripts/backup.sh
#
# For RLS-enforced databases, pg_dump must run as a superuser (or a role with
# pg_read_all_rows). Set ADMIN_DATABASE_URL to that connection; otherwise the
# script uses DATABASE_URL_UNPOOLED, then DATABASE_URL. ADMIN_DATABASE_URL is
# also used by verify_backup.sh so the restore drill can create/drop scratch
# databases. A pooled URL is refused.
#
# Encryption: set BACKUP_AGE_RECIPIENT to an age public key and install age.
# The dump is encrypted before it leaves the host, the plaintext is deleted, and
# the checksum covers the encrypted file. Decrypt before restore:
#
#   age --decrypt --identity key.txt --output restore.dump skulapp-*.dump.age
#   bash scripts/verify_backup.sh restore.dump
#
# Dead-man switch: set BACKUP_PING_URL (healthchecks.io, Cronitor, or any URL
# that expects a GET). A success pings the URL; a failure pings
# "$BACKUP_PING_URL/fail" so a missed or broken backup raises an alert instead
# of waiting for someone to notice.
#
# Schedule with cron (02:15 UTC) or a systemd timer. Restore drills are in
# scripts/verify_backup.sh; a backup that has never been restored is a guess.
set -Eeuo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
# pg_dump needs to bypass RLS and a direct session: it sends session-level SET
# statements that a transaction pooler (Neon -pooler, PgBouncer) does not
# support. Prefer the admin URL, then the direct URL, and refuse a pooler.
if [[ -n "${ADMIN_DATABASE_URL:-}" ]]; then
  DUMP_URL="$ADMIN_DATABASE_URL"
elif [[ -n "${DATABASE_URL_UNPOOLED:-}" ]]; then
  DUMP_URL="$DATABASE_URL_UNPOOLED"
else
  DUMP_URL="$DATABASE_URL"
fi
if [[ "$DUMP_URL" == *-pooler.* || "$DUMP_URL" == *pgbouncer=true* || "$DUMP_URL" == *pool_mode=transaction* ]]; then
  echo "backup failed: dump URL points at a pooled endpoint; set ADMIN_DATABASE_URL or DATABASE_URL_UNPOOLED to the direct connection string" >&2
  exit 1
fi
BACKUP_DIR="${BACKUP_DIR:-/var/backups/skulapp}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

ping_monitor() {
  local suffix="${1:-}"
  [[ -n "${BACKUP_PING_URL:-}" ]] || return 0
  curl -fsS -m 10 --retry 3 "${BACKUP_PING_URL%/}${suffix}" >/dev/null \
    || echo "warning: backup monitor ping failed" >&2
}

on_error() {
  local status=$?
  echo "backup failed with status $status" >&2
  ping_monitor "/fail"
  exit "$status"
}
trap on_error ERR

mkdir -p "$BACKUP_DIR"
umask 077

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
plainfile="$BACKUP_DIR/skulapp-$timestamp.dump"
file="$plainfile"

echo "backing up to $plainfile"
pg_dump "$DUMP_URL" \
  --format=custom \
  --no-owner \
  --no-privileges \
  --file="$plainfile"

# Encrypt at rest and in transit. A dump holds every school's data, so a
# readable copy in a bucket is one leaked credential away from a breach.
if [[ -n "${BACKUP_AGE_RECIPIENT:-}" ]]; then
  command -v age >/dev/null || { echo "BACKUP_AGE_RECIPIENT is set but age is missing" >&2; exit 1; }
  age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" --output "$plainfile.age" "$plainfile"
  rm -f "$plainfile"
  file="$plainfile.age"
fi

sha256sum "$file" > "$file.sha256"

# Optional off-host copy. Set BACKUP_S3=s3://bucket/prefix and install awscli.
# Cloudflare R2 is S3-compatible: configure the AWS CLI with R2 credentials and
#   AWS_ENDPOINT_URL=https://<accountid>.r2.cloudflarestorage.com
if [[ -n "${BACKUP_S3:-}" ]]; then
  command -v aws >/dev/null || { echo "BACKUP_S3 set but aws CLI is missing" >&2; exit 1; }
  aws s3 cp "$file" "$BACKUP_S3/" --only-show-errors
  aws s3 cp "$file.sha256" "$BACKUP_S3/" --only-show-errors
fi

find "$BACKUP_DIR" -maxdepth 1 -name 'skulapp-*.dump' -mtime "+$RETENTION_DAYS" -print -delete
find "$BACKUP_DIR" -maxdepth 1 -name 'skulapp-*.dump.age' -mtime "+$RETENTION_DAYS" -print -delete
find "$BACKUP_DIR" -maxdepth 1 -name 'skulapp-*.dump.sha256' -mtime "+$RETENTION_DAYS" -print -delete
find "$BACKUP_DIR" -maxdepth 1 -name 'skulapp-*.dump.age.sha256' -mtime "+$RETENTION_DAYS" -print -delete

ping_monitor ""
echo "backup complete: $(du -h "$file" | cut -f1)"
