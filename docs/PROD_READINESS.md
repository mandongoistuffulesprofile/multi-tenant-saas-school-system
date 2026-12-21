# Production readiness

Verified on 2026-12-21 for the reference deployment: **about 10 schools on one
VPS** (4 vCPU, 8 GB RAM, 100 GB SSD, Docker Compose, Caddy TLS). This is the
evidence-backed status, not a feature wish list.

## Covered by CI on every push

| Check | Where |
| --- | --- |
| `go build ./...`, `go vet ./...`, `go test ./... -count=1` | `backend` job |
| Fresh database migration, idempotency and table count | `migrations` job |
| Tenant isolation through a non-superuser role (`cmd/rlscheck`) | `backend` job |
| Offline JWT rejection, route guards, tenant middleware | Go unit/integration tests |
| `npm ci`, Vite build, bundle budget, `tsc --noEmit`, Vitest | `frontend` job |
| SPA API calls match registered API routes | `frontend` job |
| Screenshot manifest matches `App.tsx` | `frontend` job |
| Seeded stack, real build and critical routes over HTTP | `screenshot-smoke` job |
| Real `pg_dump`, checksum check and restore into a scratch database | `restore-drill` job |
| Production Compose: build, migrate twice, ready gate, bootstrap login | `prod-compose` job |
| Trivy scan of the built API and web images (CRITICAL/HIGH) | `image-scan` job |
| `govulncheck`, `npm audit`, `golangci-lint`, secret scan | `security` job |
| Proxy/health behaviour of the root preview server | `node-proxy` job |

Deploy and rollback workflows exist in `.github/workflows/deploy.yml` and
`rollback.yml`. They need the environment secrets and domain variables before
they can run against a real host.

## Production baseline

| Area | State |
| --- | --- |
| Schema | `migrations/0001_baseline.sql` plus 80 incremental migrations (81 total); checksummed, advisory-locked runner. |
| Tenant isolation | FORCE RLS on every tenant table; transaction-local `set_config`; platform-admin bypass policies; explicit `tenant_id` predicates as a second layer. |
| Auth | Argon2id; 15-minute HS256 JWT with issuer/audience check; rotating refresh tokens; HttpOnly cookies with CSRF double-submit; Redis rate limits and lockouts. |
| Recovery | Three hashed security questions, or a one-time code issued by a platform admin after verification; codes are single-use, 30-minute expiry. |
| Money | Exact decimals (`NUMERIC` + `shopspring/decimal`), JSON strings on the wire, integer minor-unit handling where used; M-Pesa durable inbox with idempotent allocation; outbox with `SKIP LOCKED` and backoff. |
| Report cards | Server-side PDF from the stored card, role-gated and audited. |
| Database guards | `statement_timeout=30s`, `idle_in_transaction_session_timeout=600s`, pool 20 open / 8 idle per API instance. |
| Backups | Nightly `pg_dump -Fc`, SHA-256, optional `age` encryption, optional S3/R2 upload, 14-day local retention, optional dead-man ping. CI restores a real dump every push. |
| Monitoring | `/health`, `/health/ready`, JSON request logs with request and tenant IDs, Prometheus metrics behind `METRICS_TOKEN`, optional Uptime Kuma profile. |
| Edge | Caddy TLS + HSTS + security headers; `/metrics` blocked publicly; only ports 80/443 published; distroless non-root API image. |
| Images | API: distroless static, non-root, no shell. Web: nginx with precompressed assets and immutable hashed assets. |
| Brand | Public product name is **Termly**. Old names remain only in internal identifiers and history (see `docs/BRAND_AND_LAUNCH.md`). |

## What still needs the real host

These steps need credentials, DNS or a host and cannot be proven in CI:

1. Point DNS at the VPS, run `scripts/provision_production_server.sh`, and
   verify TLS and the bootstrap sign-in.
2. Enable disk encryption on the VPS and fill real `JWT_SIGNING_KEY`,
   `METRICS_TOKEN` and M-Pesa secrets in `.env.prod`.
3. Configure Daraja credentials (and `MPESA_WEBHOOK_TOKEN` and/or
   `MPESA_ALLOWED_IPS`). Without them callbacks are recorded as unverified and
   STK pushes stay disabled.
4. Configure SMTP and SMS credentials. Without them outbound messages are
   logged, not sent.
5. Set `BACKUP_S3` (or R2) with `BACKUP_AGE_RECIPIENT`, schedule the backup
   cron entry, and confirm the dead-man ping arrives.
6. Start the optional Uptime Kuma profile, add the monitors in
   `docs/MONITORING.md`, and configure an alert channel.
7. Run one restore drill on the host and record its duration and date.
8. Run `scripts/verify_deployment.sh <domain>` against the live host.

## Known limits for this scale

- Single VPS: one host failure takes the service down until restore or
  redeploy. RPO 24 hours, RTO 4 hours (`docs/INFRA.md`, `docs/DR.md`).
- Point-in-time recovery (WAL archiving) is documented, not enabled by default.
- One API instance; background workers use `SKIP LOCKED`, so a second instance
  is safe to add later.
- No third-party penetration test, ISO 27001 or SOC 2 audit yet.
- No browser end-to-end suite or automated accessibility audit yet; the
  screenshot smoke job covers critical routes over HTTP.
- Application-level column encryption is not implemented; data at rest relies
  on host disk encryption and encrypted backups.

## Report card PDFs

`GET /api/v1/reports/cards/:card_id/pdf` returns the stored report card as a
PDF (`application/pdf`, inline filename `report-card-<card_number>.pdf`,
`Cache-Control: private, no-store`), generated by `internal/reports` with the
standard library, so the distroless image needs no fonts or PDF toolchain.

- **Who can call it:** school administrators/academic staff, parents and
  guardians (same role gate as `GET /reports/cards/:card_id`). Parents and
  guardians can download only cards for linked learners; other cards return
  `404`. Parent/guardian downloads are audited as
  `REPORT_CARD_PDF_DOWNLOAD`.
- **What it contains:** school name, learner name, admission number, grade,
  term and year, overall grade, total/max score, percentage, class position,
  class-teacher and head-teacher remarks, status, generation timestamp and
  signature/stamp lines. Draft cards are included so the school sees what it
  will publish.
- **Print page:** `/reports/cards/:card_id/print` is the SPA review surface. It
  is not the issued document; its download action calls this endpoint.

## Year-end rollover and learner import

- `POST /api/v1/academic/rollover` is preview-only unless the request sends
  `{"apply": true}` or `{"dry_run": false}`. The plan maps the Kenyan ladder
  (PP1 → PP2 → Grade 1 … → Grade 9); Grade 9 enrolments are marked `COMPLETED`.
  Applying creates missing class groups and moves active enrolments.
- `POST /api/v1/imports/learners` takes `{csv, dry_run}` and classifies rows as
  `IMPORTABLE`, `DUPLICATE` or `INVALID`. Only importable rows are inserted.
- Both routes require `SCHOOL_ADMIN` and a tenant-scoped transaction. Applied
  operations are audited (`ACADEMIC_ROLLOVER_APPLIED`,
  `LEARNER_IMPORT_APPLIED`); previews write nothing.
