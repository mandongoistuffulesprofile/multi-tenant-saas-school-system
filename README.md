# Termly — school management SaaS for Kenyan CBC schools

Termly runs the school day, the term and the fee book in one place for Kenyan
CBC schools (PP1 to Grade 9). Teachers mark attendance and record CBC
assessments. School administrators manage enrolment, fees, M-Pesa receipts and
report cards. Parents see progress, fees and consent notices on a phone. The
interface is in English and Kiswahili, and it keeps working when the network
drops.

One deployment serves many schools. Each school gets its own address
(`<school>.termly.co.ke`), its own sign-in and its own data boundary, enforced
by PostgreSQL row-level security. A platform console onboards schools, manages
subscriptions and handles support. The reference deployment is 10 schools on
one VPS (4 vCPU, 8 GB RAM, 100 GB SSD).

**Stack:** Go 1.26 + Gin + PostgreSQL 18 + Redis 7 API; React 18 + TypeScript
+ Vite SPA shipped as an installable PWA; Docker Compose behind Caddy with
automatic TLS.

**Status:** production-ready for a school group of about 10 schools. CI
builds the API and SPA, applies every migration twice, checks tenant isolation
and checks that SPA API calls match registered routes, runs the Go and Vitest
suites, runs a real backup-and-restore drill, brings up the production Compose
stack and signs in through it, scans the built images, and runs dependency and
secret scans. See [docs/PROD_READINESS.md](docs/PROD_READINESS.md) for the
evidence checklist and [SECURITY.md](SECURITY.md) for the security model.

**Public brand:** Termly (`termly.co.ke`). Older names (Shule Yetu, SkulApp)
remain only in internal identifiers and history so live data and sessions are
not broken; see [docs/BRAND_AND_LAUNCH.md](docs/BRAND_AND_LAUNCH.md).

**Project docs:** [Architecture](ARCHITECTURE.md) ·
[Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) ·
[Changelog](CHANGELOG.md) · [Runbook](docs/RUNBOOK.md) ·
[Monitoring](docs/MONITORING.md) · [Service levels](docs/SLO.md).

## Repository layout

| Path | Purpose |
| --- | --- |
| `backend/` | Go API. Entrypoint `cmd/api`; domain packages in `internal/<domain>/`; migration runner in `cmd/migrate`. |
| `frontend/` | React/Vite SPA. Entry `index.html` → `src/main.tsx` → `src/App.tsx`; pages in `src/pages/`. |
| `migrations/` | Canonical schema: `0001_baseline.sql` plus incremental hardening. Legacy slices live under `migrations/archive/`. |
| `infrastructure/docker/` | Dev Compose, production Compose, Caddyfile and environment templates. |
| `scripts/` | Backup, restore, verification, role provisioning and deployment helpers. |
| `docs/` | Fix plan, operations runbook and architecture notes. |

## Quick start (local, one command)

On a fresh clone, install the toolchains and dependencies once. The script is
Linux only and reads every version from the repository (Go from `go.mod`,
PostgreSQL/Redis from the compose file, Node from `package.json`):

```bash
./install_all.sh             # install, then migrate + demo seed
./install_all.sh --check     # print the plan, change nothing
./install_all.sh --deps-only # modules, npm ci and a compile check only
./install_all.sh --docker    # leave PostgreSQL/Redis to launch_all.sh
./install_all.sh --with-chrome  # + Chromium for the screenshot harness
```

On NixOS it installs tools with `nix profile` and prints the `configuration.nix`
lines for the services instead of editing system configuration.

Then:

```bash
./launch_all.sh
```

- Uses the local PostgreSQL/Redis if they are already running; otherwise starts
  them with `infrastructure/docker/docker-compose.yml`.
- Applies migrations and the idempotent demo seed, then creates
  `admin@demo.test` (`SCHOOL_ADMIN`, school code `demo-school`) and
  `platform@demo.test` (`SAAS_ADMIN`, school code `platform-ops`) if they do
  not exist. Generated passwords are printed once.
- Serves the SPA at <http://127.0.0.1:5173> and the API at
  <http://127.0.0.1:8080>.
- Rerun with `RESET_DEMO_PASSWORD=1 ./launch_all.sh` to rotate and reprint the
  demo passwords; use `SEED=0 ./launch_all.sh` to skip the demo tenant.
- `python3 dev.py` is a compatibility alias for the same launcher.

The launcher exports its own local `DATABASE_URL`, so a stale `backend/.env`
cannot silently point the API at a remote database. It never kills whatever is
already listening on 5432/6379.

## Quick start (Windows)

Windows is supported for development, testing and demos. The full step-by-step
guide (tools, clone, database, API, web app, checks and troubleshooting) is in
[docs/WINDOWS.md](docs/WINDOWS.md).

## Quick start (Docker)

```bash
cd infrastructure/docker
docker compose up -d --build
```

- API: <http://localhost:8080> (`/health`, `/health/ready`, `/metrics`)
- PostgreSQL: `localhost:5432` (`school_admin` / `dev_secret_password` / `school_system`)
- Redis: `localhost:6379`

PostgreSQL is pinned to **18** because the baseline uses named `NOT NULL` constraints. A one-shot `migrate` service applies `migrations/*.sql` through `cmd/migrate` (checksummed, advisory-locked, recorded in `schema_migrations`) before the API starts.

## Local development

### Backend

```bash
cd backend
cp .env.example .env       # local PostgreSQL/Redis defaults
set -a; . ./.env; set +a   # export the variables; Go does not read .env itself
go build ./...
go run ./cmd/migrate -dir ../migrations -seed
go run ./cmd/api
```

Or let `./launch_all.sh` do all of the above (including migrations and demo
accounts). The script is the recommended path because it also verifies the
database connection and waits for `/health`.

Demo seed (only when `-seed` is passed) creates the `demo-school` tenant, learner `DEMO-001` and a guardian — no credentials. Create the admin with `go run ./cmd/devuser`, which prints a generated password once.

Run the checks before committing:

```bash
cd backend
go build ./... && go vet ./... && go test ./...
```

The tenant-isolation test runs only when `TEST_DATABASE_URL` points at a disposable migrated database:

```bash
TEST_DATABASE_URL="$DATABASE_URL" go test ./internal/db -run TestTenantRLS -v
```

### Frontend

The workspace has one lockfile: `package-lock.json` at the repository root. It
covers the preview server and the `frontend` workspace, so install from the root
and never run `npm install` inside `frontend/` (that would create a second
lockfile that drifts).

```bash
npm ci                     # from the repository root, from package-lock.json
cd frontend
cp .env.example .env       # VITE_API_BASE=/api/v1
npm run dev                # http://localhost:3000, proxies /api to :8080
npm run build
npx tsc --noEmit           # type check
npm test                   # Vitest: auth store + session bootstrap
```

`npm test` runs the hermetic Vitest suite (`vitest.config.ts`, jsdom). It is
part of CI, alongside the build and type check.

## Production (single VPS)

This Compose stack is the only production path. Caddy terminates TLS, the `web`
service serves the built SPA, and `api` serves `/api`, `/webhooks` and
`/health`. Nothing else is deployed.

The root `server.ts` is a preview server, not a deployment. `npm run dev` serves
the SPA with Vite against the in-memory demo API, and `npm start` serves
`frontend/dist` and forwards `/api`, `/webhooks` and `/health` to the Go API on
port 8080. Both listen on port 3000 in one Node process, with no TLS, no
database container and no health-gated rollout. Use it for a laptop, a demo or a
preview host only. In `npm start` mode the server prints a warning that says
the same thing.

```bash
cd infrastructure/docker
cp .env.prod.example .env.prod          # fill every secret
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build

# First login (fresh databases have no users). Creates the platform owner,
# prints the generated password once. Re-running resets that password.
docker compose -f docker-compose.prod.yml --env-file .env.prod run --rm bootstrap
```

Then sign in at `https://$DOMAIN`, open **SaaS → Onboard tenant**, and the new
school walks through profile → calendar → structure → finance → seeds →
hand-off. M-Pesa, SMTP and SMS credentials are optional; without them the API
logs outbound messages and keeps STK pushes disabled.

Only Caddy publishes ports 80/443. PostgreSQL, Redis and the API stay on the private Docker network. Caddy terminates TLS, serves the SPA and proxies `/api`, `/webhooks` and `/health` to the API; `/metrics` is blocked publicly. Use `scripts/deploy.sh` for a health-gated rollout with rollback to the previous image tag.

On a fresh Ubuntu/Debian VPS, `sudo -E bash scripts/provision_production_server.sh app.termly.co.ke termly.co.ke` installs Docker, configures UFW, generates `.env.prod` with fresh secrets and runs the deploy. The second argument is `PLATFORM_DOMAIN`; set `COMPLEMENT_HOSTS` in the environment to write the first school hosts. Point DNS at the VPS first; the health gate uses HTTPS.

Secrets (`DATABASE_URL`, `REDIS_URL`, `ADMIN_DATABASE_URL`, `BACKUP_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_DEFAULT_REGION`, `AWS_ENDPOINT_URL`, `JWT_SIGNING_KEY`, `MPESA_WEBHOOK_TOKEN`, `METRICS_TOKEN`) must come from the environment or a secret manager. `DATABASE_URL` and `REDIS_URL` may point at external services; for the bundled Postgres, `POSTGRES_PASSWORD` must match the password in `DATABASE_URL`. `DATABASE_URL_UNPOOLED` is the direct URL used by migrations, backups and one-shot tools when `DATABASE_URL` is a pooled endpoint (Neon `-pooler` host or PgBouncer). `ADMIN_DATABASE_URL` is the superuser or BYPASSRLS URL required for backups and role provisioning. Backup, restore and verify scripts prefer it, then `DATABASE_URL_UNPOOLED`, then `DATABASE_URL`, and refuse a pooled endpoint. `AWS_ENDPOINT_URL` may be blank for AWS S3. Never commit `.env.prod`.

## Report cards and PDFs

`GET /api/v1/reports/cards/:card_id/pdf` streams a report card as a real PDF
(`application/pdf`, `Content-Disposition: inline`, `Cache-Control: private,
no-store`) generated on the server from the stored `report_cards` row. It is
not a screenshot of the browser print page: the school hands the parent a
fixed document, and the file cannot be edited in the browser before saving.

- **Who can call it:** academic staff, parents and guardians. Parents and
guardians are limited to learners linked to their account; any other card, an
unknown card, or a card outside the caller's tenant returns `404` rather than
revealing that the card exists. Parent/guardian downloads are written to the
audit log as `REPORT_CARD_PDF_DOWNLOAD`.
- **What it contains:** school name, learner name and admission number, grade,
term and academic year, overall grade, total/max score, percentage, class
position, class-teacher and head-teacher remarks, and the generation timestamp
with signature/stamp lines. It is rendered with the standard library, so the
distroless API image needs no fonts or PDF toolchain.
- **How it differs from the print page:** `/reports/cards/:card_id/print` in
the SPA is a browser review surface for the same stored card; it is not the
issued document and nothing on it is authoritative. The print page fetches
this endpoint for the download, so the PDF and the on-screen card come from
one server-side source.

## Year-end rollover and learner import

`POST /api/v1/academic/rollover` is **preview-only unless the request
explicitly opts into writing**: send `{"apply": true}` or `{"dry_run":
false}`. With no flag, `dry_run: true`, or `?dry_run=true`, it returns the
promotion plan and writes nothing, so a missing or mistyped flag can never
promote a learner. The plan maps the Kenyan ladder (PP1 → PP2 → Grade 1 … →
Grade 9), reports per-grade learner and stream counts, and treats Grade 9 as
graduation (the enrolment is marked `COMPLETED`, not deleted). Applying creates
missing class groups in the target year and moves each learner's active
enrolment.

`POST /api/v1/imports/learners` takes `{csv, dry_run}` and classifies every row
as `IMPORTABLE`, `DUPLICATE` (the admission number already exists or repeats in
the file) or `INVALID` (missing names/admission number, unknown grade).
Duplicates and invalid rows are reported with reasons and never inserted; the
SPA screen is `/imports/learners`, linked from the learners directory. Both
routes require a school-administrator role and run in the tenant-scoped
transaction, so RLS applies to every read and write.

**Audit.** Only applied operations are audited; previews and dry runs write
nothing. Both events are attributed to the signed-in administrator and are
visible in the tenant audit log and the platform console:

| Action | Trigger | Records |
| --- | --- | --- |
| `ACADEMIC_ROLLOVER_APPLIED` | A school administrator applies a year-end rollover (`apply: true` / `dry_run: false`) | `from_year_id`, `to_year_id` (also the event's record), `promoted`, `graduating`, `total_learners` |
| `LEARNER_IMPORT_APPLIED` | A school administrator applies a learner CSV import (`dry_run: false`) | `rows_created`, `total_rows`, `duplicates`, `invalid` |

## API: money and amounts

**Monetary amounts in finance API responses are JSON strings holding exact decimals, not JSON numbers.** Parse them before doing arithmetic; do not treat them as floats.

```json
{
  "invoice_id": "inv-1",
  "total_amount": "123456789.12",
  "amount_paid": "0.01",
  "amount_outstanding": "123456789.11"
}
```

- Amounts are `NUMERIC` in PostgreSQL and `money.Decimal` (shopspring/decimal) in Go, so no value passes through an IEEE-754 double. `"0.01"` and `"123456789.12"` round-trip exactly.
- The quoted form is deliberate: a JSON number is a double in most clients, and `123456789.12` cannot be represented exactly there. The wire shape is pinned by `backend/internal/finance/invoice_json_test.go`.
- This covers the finance surface: invoices and invoice lines (`unit_amount`, `line_amount`, `total_amount`, `amount_paid`, `amount_outstanding`), payments and receipts, allocations, M-Pesa events and reconciliation, and the value ledger.
- **Client guidance:** parse with a decimal type (`decimal.js`, `big.js`, Python `Decimal`, Java `BigDecimal`) and format only for display. `Number(x)`/`parseFloat` is fine for rendering a single label, not for summing, comparing or writing back.
- **Requests may send either form:** the decoders accept `"1250.00"` and `1250.00`. Sending the string is recommended, since it survives the round trip unchanged.
- **No exceptions left:** fee structures (`GET /finance/fee-structures`) send `amount_per_term` and `amount_per_year` the same way — as decimal strings.

## Architecture notes

- **Tenancy:** `schools(tenant_id)` is the tenant root; `users` is global; authorization lives in `tenant_memberships`. Domain rows carry `tenant_id VARCHAR(50)`.
- **RLS:** `migrations/0009_force_rls.sql` enables and **forces** RLS on every table with a `tenant_id`, so even the owner is subject to policies. `TenantTxMiddleware` sets `app.current_tenant_id` (and `app.current_user_role` for platform admins) transaction-locally; `0028_platform_admin_rls.sql` and `0030_rls_remaining_tables.sql` add the cross-tenant `platform_admin_bypass` policies. Handlers still keep explicit `WHERE tenant_id = $n` predicates as defence in depth. Backups must use an admin/superuser URL (`ADMIN_DATABASE_URL`) because FORCE RLS blocks `pg_dump` for the owner.
- **Auth:** Argon2id passwords, HS256 JWTs with issuer/audience validation, refresh-token rotation persisted in `refresh_tokens`. Login also sets HttpOnly `access_token`/`refresh_token` cookies and a readable `csrf_token`; cookie-authenticated mutations require `X-CSRF-Token` (double submit). The SPA still uses bearer tokens, so cookie-only mode is a follow-up.
- **Money:** every amount is an exact decimal, serialised as a JSON string (see [API: money and amounts](#api-money-and-amounts)). invoice → payment → allocation model. M-Pesa C2B callbacks write to a durable inbox and a worker allocates idempotently on `(tenant_id, trans_id)`.
- **Async:** correlation outbox with `FOR UPDATE SKIP LOCKED`, attempt tracking and retry backoff; M-Pesa has its own worker.
- **Observability:** structured JSON request logs, request IDs, `/metrics` counters, DB + Redis readiness, graceful SIGTERM shutdown.
- **CBC:** assessment events + result history rather than overwriting rows.
- **Offline:** PWA service worker and queued sync (`/sync/push`, `/sync/pull`).
- **i18n:** English and Kiswahili.

## Database baseline

`migrations/0001_baseline.sql` is the single source of truth for the schema. It was dumped from the working PostgreSQL 18 database and reviewed. Incremental migrations add RLS hardening, the M-Pesa inbox, runtime tables, user profile names, outbox retry scheduling, audit request IDs and payment-channel uniqueness. The earlier `slice0`–`slice8` files are archived because they described contradictory generations of the schema (UUID `tenants`/`users.id` versus `VARCHAR` `schools`/`users.user_id`). Do not apply the archive to a new database.

## Operations

- Backups: `scripts/backup.sh` (`pg_dump -Fc` + SHA-256, optional `BACKUP_S3`, optional `age` encryption with `BACKUP_AGE_RECIPIENT`, optional dead-man ping with `BACKUP_PING_URL`).
- Restore: `scripts/restore.sh` (destructive, requires `CONFIRM_RESTORE=yes`).
- Restore drill: `scripts/verify_backup.sh` restores into a scratch database and checks table/RLS counts.
- Runbook: `docs/RUNBOOK.md`.
- Monitoring: `docs/MONITORING.md` (Uptime Kuma on `/health/ready` and the SPA,
  alerts, `/metrics` with `METRICS_TOKEN`).
- Rollout: `scripts/deploy.sh`.
- Fresh-host rehearsal, including Caddy TLS: [docs/DEPLOY_REHEARSAL.md](docs/DEPLOY_REHEARSAL.md), checked by `scripts/verify_deployment.sh <domain>`.
- Brand, subdomain naming, launch assets and the Termly rename checklist: [docs/BRAND_AND_LAUNCH.md](docs/BRAND_AND_LAUNCH.md).
