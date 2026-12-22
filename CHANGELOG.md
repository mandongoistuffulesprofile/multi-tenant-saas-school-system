# Changelog

All notable changes to Termly are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- `SECURITY.md`, `ARCHITECTURE.md`, `CONTRIBUTING.md` and this changelog.
- CI security job: `govulncheck`, `golangci-lint`, `npm audit` and gitleaks
  secret scanning, wired into the Slack result notification.
- Dependabot configuration for Go modules, npm, GitHub Actions and Docker.
- `.golangci.yml` and `.gitleaks.toml` so the checks run the same on every
  machine and in CI.
- `scripts/backup_compose.sh` and a cron entry installed by the VPS
  provisioning script, so the nightly backup runs without manual steps.
- `docs/WINDOWS.md`: a complete guide to run the full stack on a fresh Windows
  PC (tools, clone, database, API, web app, checks, troubleshooting).

### Changed

- README rewritten around the product, users, architecture and verified
  production status.
- Vite development server proxies `/api`, `/webhooks` and `/health` to the
  local Go API, so the default relative `VITE_API_BASE` works without CORS
  setup on Linux, macOS and Windows.
- `docs/PROD_READINESS.md` refreshed to match the current repository.
- Database connection pools set statement and idle-in-transaction timeouts.
- Docker log rotation limits (10 MB x 5 files per service) on every
  production service.
- PostgreSQL tuned for the 10-school single-VPS deployment
  (`shared_buffers=1GB`, `effective_cache_size=4GB`, slow-query log at
  500 ms, `wal_compression=on`), Redis capped at 256 MB with `noeviction`,
  and a 30 s API stop grace period for in-flight drain.
- Golangci-lint findings fixed: unchecked business errors (Exec, Scan, Commit,
  JSON decoding), dead code removed, and `slog` kept as the only logger.

### Fixed

- Pooled database URLs (Neon `-pooler`, PgBouncer transaction mode) are now
  handled correctly. The API skips session-level `SET` on a pooled URL and
  applies statement and idle-in-transaction timeouts per transaction; it passes
  `application_name` as a connection parameter. `cmd/migrate` refuses a pooled
  URL, and one-shot admin tools prefer `DATABASE_URL_UNPOOLED`. Backup, restore
  and verify scripts prefer `ADMIN_DATABASE_URL`, then `DATABASE_URL_UNPOOLED`,
  then `DATABASE_URL`, and refuse a pooled endpoint (`pg_dump` and
  `pg_restore` need a direct session).

### Removed

- Unused `ENCRYPTION_KEY` configuration. Data at rest relies on host disk
  encryption and encrypted off-host backups.
- Scratch and internal files from the repository root and `backend/`.
