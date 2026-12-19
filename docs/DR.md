# Disaster recovery and point-in-time recovery

Targets: **RPO 15 minutes**, **RTO 4 hours**. A nightly dump alone cannot meet
RPO 15 minutes: it leaves up to 24 hours of fee payments, attendance and report
cards exposed to loss. Use both layers below.

## Layer 1 — nightly encrypted logical backup (provided)

`scripts/backup.sh` writes a custom-format `pg_dump` (as `ADMIN_DATABASE_URL`),
encrypts it with `age` when `BACKUP_AGE_RECIPIENT` is set, writes a SHA-256
checksum, copies both to S3/R2 when `BACKUP_S3` is set, applies
`RETENTION_DAYS` (default 14), and pings `BACKUP_PING_URL` (or `/fail` on
error) as a dead-man switch.

Install the schedule on the host:

```bash
sudo mkdir -p /etc/skulapp
sudo cp infrastructure/systemd/skulapp-backup.* /etc/systemd/system/
# /etc/skulapp/backup.env (root only, chmod 600):
#   DATABASE_URL=postgres://...
#   ADMIN_DATABASE_URL=postgres://backup_role:...@127.0.0.1:5432/school_system
#   BACKUP_DIR=/var/backups/termly
#   BACKUP_AGE_RECIPIENT=age1...
#   BACKUP_S3=s3://bucket/termly
#   AWS_ACCESS_KEY_ID=...
#   AWS_SECRET_ACCESS_KEY=...
#   AWS_ENDPOINT_URL=https://<accountid>.r2.cloudflarestorage.com
#   BACKUP_PING_URL=https://hc-ping.com/<uuid>
sudo systemctl daemon-reload
sudo systemctl enable --now skulapp-backup.timer
systemctl list-timers skulapp-backup.timer
sudo systemctl start skulapp-backup.service   # run once now
```

Keep the `age` private key off the database host. A dump that is never restored
is a guess: run the drill below at least monthly and record the date.

## Layer 2 — point-in-time recovery (WAL archiving)

Enable continuous WAL archiving so a failed migration, bad delete or dropped
table can be restored to any minute. Choose one and verify it on a scratch host:

- **Managed PostgreSQL** (Neon, RDS, Cloud SQL, Azure): enable automated backups
  and PITR in the provider console, set the retention window to at least 14
  days, and take a manual snapshot before every production migration.
- **Self-hosted PostgreSQL 18** (the VPS compose stack): run pgBackRest or WAL-G
  as a sidecar that pushes base backups and archived WAL to the same encrypted
  off-host bucket. Minimum server settings:

  ```conf
  wal_level = replica
  archive_mode = on
  archive_timeout = 60          # bound RPO even on a quiet database
  archive_command = 'wal-g wal-push %p'
  restore_command = 'wal-g wal-fetch %f %p'
  ```

  `archive_timeout = 60` also ships partial segments, so the worst-case loss is
  about a minute of commits, not 16 MB of WAL. Confirm archive success with
  `SELECT archived_count, failed_count, last_failed_wal FROM pg_stat_archiver;`
  — `failed_count` must not grow and `last_failed_wal` must be empty.

## Restore drill (record every run)

1. Decrypt the latest dump if encrypted:
   `age --decrypt --identity key.txt --output /tmp/restore.dump <file>.dump.age`
2. Restore into a scratch database and verify table, migration and RLS policy
   counts:
   `DATABASE_URL=postgres://... ./scripts/verify_backup.sh /tmp/restore.dump`
3. For PITR: restore the base backup to a new host, replay WAL to a timestamp
   just before the incident (`recovery_target_time`), start the API against it
   read-only, and spot-check the last payment, attendance register and report
   card before switching traffic.
4. Copy the command output and timestamp into the table below.

| Date (UTC) | Backup file / WAL target | Restored by | Result | Notes |
| --- | --- | --- | --- | --- |
| _pending first production drill_ | | | | |

## Migration safety

Take a fresh snapshot or base backup immediately before any deploy that runs a
migration. Migrations are forward-only; if one fails, restore the backup or
recover to the timestamp before the deploy, then fix the migration on a scratch
copy.
