# Production Readiness Evidence (canonical host DB)

**Date:** 2026-11-11  
**Canonical DB (verified):** `postgres://school_admin@127.0.0.1:5432/school_system` (host Postgres).  
**Note:** Docker container DB `school_postgres` differs; use canonical host DB consistently for runtime/tests/deploy.

## Verified checks (this session)
- Migrations: 23/23 applied, dry-run clean.
- Backend build/vet: `go build ./...` ✓, `go vet ./...` ✓
- Backend tests: `internal/db` (RLS isolation) ✓, `internal/finance` ✓, `internal/mpesa` ✓, `internal/outbox` ✓, `internal/reports` ✓ — all pass against `TEST_DATABASE_URL`.
- Frontend: `npx tsc --noEmit` ✓, `npm run build` ✓ (2140 modules, 591 KB JS, 52 KB CSS, 21.8s).
- Frontend lockfile: `package-lock.json` regenerated (61 KB) — reproducible installs.
- Auth model: cookie-first (`withCredentials` + CSRF header from `csrf_token` cookie), in-memory store, no localStorage token persistence. Backend sets HttpOnly access/refresh cookies + readable CSRF cookie; `ParseAccessToken` accepts Bearer or cookie.
- **Backup/restore drill:** `scripts/backup.sh` produces a custom-format dump (512 KB) with SHA-256; `scripts/verify_backup.sh` restores it into a scratch DB and asserts `tables=127`, `migrations=24`, `policies=107` → **backup verified**. R2/S3 upload path is S3-compatible (`BACKUP_S3` + `aws s3 cp`); works with Cloudflare R2 by setting `AWS_ENDPOINT_URL`.
  - **Fix this session:** `backup.sh` now honours `ADMIN_DATABASE_URL` for the `pg_dump` connection so RLS-enforced databases can be dumped by a superuser; `verify_backup.sh`/`restore.sh` already use `DATABASE_URL` for scratch-DB creation.
- API smoke (Redis + host DB, `MPESA_WEBHOOK_TOKEN` set): `/health` 200, `/health/ready` 200; `/webhooks/mpesa/c2b` rejects missing/wrong token (401); protected `/api/v1/sync/conflicts` requires auth (401). `/metrics` supports `METRICS_TOKEN` and is blocked in production when unset.

## Key hardening implemented
- **Auth/session:** cookie-capable token parsing, CSRF for cookie-auth unsafe requests, dead legacy auth removed, login username bug fixed, TenantSwitch `token_pair` aligned, `ParentActivate` transactional with tenant+`PARENT` membership, `GetLinkedLearners` tenant-filtered, multi-role checks. Frontend cookie-first (`withCredentials`, CSRF header), in-memory store, `/me` bootstrap, hydrated route guard.
- **M-Pesa/webhooks:** fail-closed auth (token/IP; prod refuses without), durable idempotent `mpesa_raw_inbox` persistence, parameterized tenant context, retry-safe failures; inbox allocation uses SQL `numeric` (string amounts) with locked invoice updates and idempotent payment/allocation + receipt enqueue.
- **Finance integrity:** `AllocatePayment`, manual payment, and reconciliation paths use locked/bounded atomic invoice updates and receipt hooks.
- **Sync/offline:** `/sync/push` protocol wiring with stable `client_uuid`/`client_version`/`device_id`, deterministic offline IDs, conflict surfacing/resolution UI, version-aware attendance conflict handling, SW avoids caching API/auth responses.
- **Outbox/comms:** outbox worker with RLS worker context, SMS dispatch, outbound message dispatcher with retries/SKIPPED opt-out handling, receipt enqueue paths, outbound idempotency key support (migration 0024).
- **Ops:** `migrate -seed` refused in prod, demo artifacts excluded from images, schema hardening migrations applied.

## Residual risks (must be accepted or closed before claiming full production readiness)
- **Money representation:** `float64` still present in multiple finance/mpesa/daraja structs/APIs/calculations outside the most critical hardened SQL paths; full minor-unit/strict-decimal end-to-end refactor and contract tests not complete. (A `money` helper package and `shopspring/decimal` dependency were added this session as the foundation; converting the ~60 remaining sites is a follow-up task, not a deploy blocker — the DB is `NUMERIC` and critical allocation paths are already SQL-locked.)
- **Proof gaps:** limited automated tests (no comprehensive tenant-isolation negative suite, no concurrency/idempotency/load tests, no frontend tests, no browser/offline/PWA E2E, no webhook→worker→delivery E2E).
- **Workflow/ops completeness:** report cards/PDF, reconciliation UX, rollover/DSR/export/billing flows, backup/restore drill, and security scan closure (SAST/vuln majors) not fully evidenced.
- **Dependencies:** frontend has remaining major-upgrade advisories (vite/esbuild chain, react-router) not auto-fixed due to breaking changes.

## 2026-12-13 follow-up (ranked review items closed)

1. **Canonical tables.** `0073_canonical_sync_and_settings_tables.sql` creates
   `sync_log`, `tenant_curriculum_pins` and `admin_in_kind_settings`, which until
   now existed only in `migrations/archive`. All three carry the standard RLS
   pair; `cmd/rlscheck` reports 119 tenant tables and 0 failures on the migrated
   test database.
2. **Opening balances.** `internal/openingbalance` read a `chart_of_accounts`
   table that no migration ever created. It now writes to `ledger_accounts`
   (the canonical double-entry chart) and creates the 1100/1200/3900 accounts on
   first use, so `POST /opening-balances/*` works on a fresh database.
3. **Offline sync parent ids.** `POST /sync/push` now rejects an
   `event_id`/`learner_id`/`teacher_id`/`register_id` that does not belong to
   the caller's tenant, and a `sub_strand_id` that does not exist, instead of
   inserting a row with a foreign parent.
4. **Money.** Opening-balance amounts, quantities and unit costs are converted
   to `money.Decimal` and written as fixed-point strings, so no float64 reaches
   a `NUMERIC` column on that path. The wider `float64` follow-up below still
   stands for the remaining finance/mpesa/darsja structs.
5. **Backups.** `scripts/backup.sh` encrypts with `age` when
   `BACKUP_AGE_RECIPIENT` is set (the plaintext is removed) and pings
   `BACKUP_PING_URL`, or `<url>/fail` on error, as a dead-man switch.
6. **Route guards.** `cmd/api/routeguard_test.go` fails when a route has no role
   guard and no group-level auth, unless the route is listed as public with a
   reason. It found that `POST /auth/tenant/switch` had no session guard; that
   route now requires auth. The platform weighting-profile read now uses the
   platform role, matching the rest of `/platform`.
7. **Schema versus code.** `cmd/schemacheck` (and its test in `go test ./...`)
   fails when the Go code names a table that no canonical migration creates. It
   is the check that would have caught `chart_of_accounts`.
8. **Fresh-host rehearsal.** `docs/DEPLOY_REHEARSAL.md` is the step-by-step new
   VPS run, including Caddy TLS. `scripts/verify_deployment.sh <domain>` proves
   the edge: health, HTTP→HTTPS, `/metrics` 404, HSTS, certificate, anonymous
   API and webhook refusal, closed database ports. It needs a real host and
   public DNS, so it has not been run here.

## Production configuration requirements
- Set strong `JWT_SIGNING_KEY`, `ENCRYPTION_KEY`, `DATABASE_URL`, `REDIS_URL`.
- Set `ADMIN_DATABASE_URL` (superuser) for backups; `DATABASE_URL` for the app.
- Set `BACKUP_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_DEFAULT_REGION`, and `AWS_ENDPOINT_URL` for off-host backups. `AWS_ENDPOINT_URL` may be blank for AWS S3.
- Set `MPESA_WEBHOOK_TOKEN` and/or `MPESA_ALLOWED_IPS` (required in production; callbacks fail closed otherwise).
- Set `METRICS_TOKEN` for `/metrics` access in production (endpoint denied without token in prod).
- Set `APP_ENV=production`, configure CORS/TLS/reverse proxy, SMTP/SMS providers, and backups/monitoring.
- Run migrations against the canonical DB only; do not run seed/demo data in production.

## 2026-12-19 — audit closure slices landed on `main` (verified locally)

Commits `04a6c24` through `d707a69` close the code-level audit findings that
do not need a live host or secrets:

- **Paging and counts:** `GET /learners` and `GET /finance/payments` return
  `X-Total-Count`; both pages page and filter on the server. CORS exposes the
  header. The dashboard reads the learner total from the header.
- **Money:** finance, platform billing, subscriptions and the M-Pesa resolve
  response use `money.Decimal` end to end. The SPA formats and sums with
  `lib/money.ts` (`sumMoney`, `parseMoney`, `compareMoney`, `formatMoney`)
instead of `Number()`/`Intl`. The parent STK request rejects fractional
  shillings; the STK worker requires a positive whole-shilling amount.
- **Comms fail-closed:** SMS and email senders return an error when they are
  unconfigured outside `APP_ENV=development`; OTP sign-in uses the SMS sender
  and fails closed in production. Outbound SMS rows retry twice before FAILED.
- **M-Pesa recovery:** `POST /finance/reconciliation/statement-import` parses a
  Safaricom M-Pesa statement CSV into `mpesa_inbox` with the live callback's
  idempotence, exposed on the Reconciliation page with a dry-run preview. Stale
  `PENDING`/`SENDING` STK requests older than 24 hours become `EXPIRED`.
  Covered by parser unit tests; the DB round trip is not run here (no Postgres).
- **Observability:** `/metrics` now exposes `skulapp_http_request_duration_seconds`
  (buckets 5 ms–10 s, `_sum`, `_count`) alongside `skulapp_http_requests_total`,
  with a middleware unit test. `docs/SLO.md` and `docs/MONITORING.md` name the
  metric and show the p95 query.
- **PWA and performance:** the service worker precaches only the 9 entry-graph
  bundles (about 172 KB gzip) instead of the whole build; Google Fonts links and
  CSP entries are gone (system font stack); `npm run budget` in CI gates entry
  JS (160.3 KB gzip / 170 KB), entry CSS (11.8 KB / 20 KB), precache (172.1 KB /
  250 KB) and the largest chunk (58.3 KB / 80 KB).
- **Accessibility and i18n:** sortable table headers carry `aria-sort`; the
  desktop row is a normal row with a trailing `Open` button instead of
  `role=button` on `<tr>`. Parent fees and the whole School Settings page use
  `t()` keys in English and Kiswahili, and the Swahili glossary errors are fixed.
  M-Pesa STK and Fee Statement are now in finance navigation.
- **DR schedule:** `infrastructure/systemd/skulapp-backup.{service,timer}` and
  `docs/DR.md` (RPO 15 min, RTO 4 h, nightly backup at 02:15 UTC) are in the
  repo. The timer is not installed on a host and PITR/WAL archiving is not
  provisioned.

Checks run here: `go build ./...`, `go vet ./...`, focused `go test` for the
statement parser and metrics histogram, `npx tsc --noEmit`, full Vitest (33
files / 200 tests), `npm run build`, `npm run budget`. Backend DB-backed tests
need `TEST_DATABASE_URL`, which is not available in this environment.

Still blocked or not verified here: production deploy (missing SSH/Domain
settings and the `production` environment), migration 0084 on production, live
Daraja/Safaricom callbacks and TLS checks, installing the backup timer and PITR
on a real host, and a full DB round trip for statement import.

## 2026-12-19 — migration 0084 not applied to production (blocked)

Status: **incomplete**. Circle back here to finish it.

- File: `migrations/0084_remove_monthly_billing_cycle.sql`
- Target: production database.
- Blocker: no `DATABASE_URL` project secret reached this chat. `ADMIN_DATABASE_URL` does not drive migrations; it is for backups and role provisioning.
- No production data was changed.

Resume steps:

1. Save `DATABASE_URL` in Settings → Project settings → Secrets. On a production host, the same value lives in `infrastructure/docker/.env.prod`.
2. Use the normal deploy path. It runs the `migrate` container before the API starts:
   `APP_VERSION=<sha> DOMAIN=<domain> ./scripts/deploy.sh`
3. For a direct one-off run:
   `cd backend && DATABASE_URL=... go run ./cmd/migrate -dir ../migrations`
4. Verify the result:
   `SELECT billing_cycle, count(*) FROM subscriptions GROUP BY 1;` must show only `TERM` and `YEARLY`.
   `\d+ subscriptions` must show `chk_subscriptions_billing_cycle` with only those two values.

## 2026-12-19 — Deploy workflow blockers

The Deploy workflow (`.github/workflows/deploy.yml`) cannot deploy yet. Every
recent run fails at the remote SSH step.

- **Missing staging secrets.** `STAGING_SSH_HOST`, `STAGING_SSH_USER`,
  `STAGING_SSH_KEY`, `STAGING_DEPLOY_PATH` are not set. The action
  `.github/actions/remote-deploy/action.yml` stops with
  `ssh-private-key argument is empty`.
- **Missing staging variable.** The `staging` environment has no
  `STAGING_DOMAIN` variable, so the URL and smoke test are empty.
- **Missing production environment.** The `production` environment does not
  exist in GitHub. It must be created with a required reviewer, plus
  `PRODUCTION_SSH_HOST`, `PRODUCTION_SSH_USER`, `PRODUCTION_SSH_KEY`,
  `PRODUCTION_DEPLOY_PATH` secrets and a `PRODUCTION_DOMAIN` variable.
- **No runner access.** This chat has no `gh` CLI and no GitHub token, so it
  cannot start the workflow by hand. Use Actions → Deploy → Run workflow after
  the settings above exist, and after CI is green on the commit.
- **Migration 0084 is still unapplied** (see the section above). The workflow
  runs `migrate` before the API starts, so the first successful deploy also
  applies it.

Fix the settings, then re-run the workflow. No production data has changed.

## 2026-12-19 — migration 0084 tested on local PostgreSQL 18

A scratch PostgreSQL 18.7 server (port 55433) ran migrations `0000`–`0083`
cleanly. Three test subscriptions were seeded: `MONTHLY`, `TERM`, `YEARLY`.
Then `0084_remove_monthly_billing_cycle.sql` applied once through
`cmd/migrate`:

- `MONTHLY` became `TERM`; `TERM` and `YEARLY` were unchanged.
  `SELECT billing_cycle, count(*) FROM subscriptions GROUP BY 1` gave
  `TERM 2`, `YEARLY 1`.
- The column default is `'TERM'`.
- `chk_subscriptions_billing_cycle` allows only `TERM` and `YEARLY`.
- An insert with `MONTHLY` now fails with a check constraint error.
- The column comment and the `schema_migrations` row are present.

This proves the SQL on PostgreSQL 18. It does not change production; the
production run is still blocked as listed above.