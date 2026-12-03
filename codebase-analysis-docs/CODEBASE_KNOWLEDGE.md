# CODEBASE_KNOWLEDGE — Shule Yetu / SkulApp

Master knowledge document for the multi-tenant Kenyan primary-school SaaS.
Self-contained: a reader without repo access can understand the application
from this file alone. Supplementary detail lives in `assets/parts/` (the
ten part files this document is assembled from) and `assets/OUTLINE.md`
(the section plan).

All file references are relative paths from the repository root.

## Table of contents

1. High-Level Overview
2. Mid-Level Technical Notes
3. Deep Reference
4. Feature-by-Feature Breakdown
5. Architecture Diagram
6. Data Flow Diagram
7. ER Diagram
8. Things You Must Know Before Changing Code
9. Glossary
10. Appendix

---

# 1. High-Level Overview

# Part 01 — High-Level Overview

## What the application is

"Shule Yetu" (product name SkulApp) is a multi-tenant SaaS school-management
platform for Kenyan primary schools. One deployment hosts many schools
("tenants"); each school's data is isolated by PostgreSQL Row Level Security
(RLS) keyed on a per-transaction `app.current_tenant_id` setting. The product
covers the full operational life of a Kenyan CBC (Competency-Based Curriculum)
school: learner records, CBC assessment and report cards, attendance, fee
invoicing and collection, M-Pesa payments (Safaricom Daraja STK Push and C2B
paybill), a forensic double-entry ledger, in-kind contributions, kitchen/stock,
compliance (DPIA, consent, breach register), and a SaaS platform layer that
onboards tenants and bills subscriptions.

- Backend: Go (Gin) REST API, `backend/` — 44 domain packages under
  `backend/internal/`, wired in `backend/cmd/api/server.go`.
- Database: PostgreSQL (baseline targeted at 15/16/17 LTS compatibility; the
  working database was PostgreSQL 18), 61 sequential SQL migrations under
  `migrations/` (0000–0065; no 0050–0054, 0063).
- Cache/limiter: Redis (rate limiting, idempotency replay cache, OTP state,
  tenant status cache).
- Frontend: React 18 + TypeScript + Vite SPA, `frontend/src/` (57 pages).
- Infra: Docker Compose (dev + prod), Caddy reverse proxy, PgBouncer,
  `scripts/deploy.sh` health-gated rollout.

## Who uses it

| Actor | Role string(s) | What they do |
|---|---|---|
| SaaS platform admin | `SAAS_ADMIN`, `SUPER_ADMIN` | onboard tenants, subscriptions/plans, impersonate (audited, read-only by default), issue password reset codes |
| School leadership | `SCHOOL_ADMIN`, `HEAD`, `DEPUTY` | school settings, staff, learners, structures, publish reports, moderation |
| Bursar / finance | `BURSAR` (+admin roles) | fee structures, invoices, payments, M-Pesa reconciliation, holding tank, statements |
| Clerk | `CLERK` | administration reads, comms, gate events |
| Teacher | `TEACHER` | attendance, CBC assessment entry, offline sync (PWA) |
| Parent / Guardian | `PARENT`, `GUARDIAN` | view child's fees, attendance, report cards; initiate M-Pesa STK Push |
| Kitchen / gate devices | delegated tokens | entry validation, requisitions |

## Main features and business purpose

1. **Tenancy & platform (SaaS) operations** — `backend/internal/platform`,
   migrations 0021/0056/0029. Tenant registry, plans (BASIC/STANDARD/
   ENTERPRISE), subscriptions, usage, tenant suspension gate
   (`TenantTxMiddleware` refuses requests for `SUSPENDED` schools),
   impersonation with `imp:true` read-only JWT, and a Super Admin
   tenant-setup workflow (`/platform/tenants/:id/setup/*`).
2. **Auth & identity** — `backend/internal/auth`. JWT access (15 min) +
   refresh (30 days) with cookie+CSRF or bearer; OTP phone sign-in; password
   reset via OTP, security questions, or platform-admin support codes;
   invites; tenant switch for multi-tenant users.
3. **Onboarding wizard** — `backend/internal/wizard`, `wizard_state` table
   (migration 0017). Per-tenant draft state machine with versioned drafts so
   school setup survives interruption.
4. **Learner management** — `backend/internal/learner`. Learner CRUD,
   admission numbers, guardians directory and linking, bulk CSV import
   (`backend/internal/imports`), year-end promotion/rollover
   (`backend/internal/academic`).
5. **CBC curriculum & assessment** — `backend/internal/curriculum` (KICD
   catalogue: versions → learning areas → strands → sub-strands; migration
   0047), `backend/internal/assessment` (events, results, weighting
   profiles, moderation queue, 8-point performance levels per migration
   0048), `backend/internal/grading` (4-band/8-point scales),
   `backend/internal/knec` (national exam results import/export),
   `backend/internal/reports` (report card templates, runs, publish, PDF).
6. **Attendance & gate** — `backend/internal/attendance`. Registers and
   marks (idempotent by `client_uuid`), RFID tag issue, gate devices,
   gate events, policy and override, parent attendance read.
7. **Finance (money core)** — `backend/internal/finance`. Fee categories,
   fee structures, learner fee options, invoices (FSM-guarded state machine
   in `invoice_fsm.go`), payments, allocations, credits, adjustments,
   refunds, receipt sequences, capitation receipts, arrears, statements,
   reconciliation runs, finance dashboard. Money math via
   `backend/internal/money` (exact decimal cents), validation via
   `backend/internal/validation`.
8. **M-Pesa payments** — `backend/internal/daraja` (STK Push, OAuth token
   cache), `mpesa_inbox` durable webhook inbox (migration 0003), STK
   pusher worker, allocation worker, holding tank
   (`backend/internal/holdingtank`) for unmatched payments, delegated
   entry tokens, forensic ledger (`payment_ledger`, `ledger_events`
   hash chain, `journal_entries`/`journal_lines`,
   `backend/internal/ledger` + `backend/internal/valueledger`).
   See Part 05 and `MPESA_FORENSIC_LEDGER_SPEC.md`.
9. **In-kind & kitchen** — `backend/internal/inkind`, `kitchen`,
   `openingbalance`. In-kind items/rates/intakes (food, supplies as
   non-cash contributions), requisitions and processing, opening
   balances/arrears, stock inventory lots, value-ledger metrics.
10. **Communications** — `backend/internal/comms` + `sms` + `email`.
    Templates, broadcasts, outbound messages with opt-out enforcement,
    outbox worker with retries and leases.
11. **Compliance** — `backend/internal/compliance`. Consent notices and
    records, access logs, DSR requests, breach register, retention
    policies, DPIA.
12. **Sealed documents** — `backend/internal/sealed`, migrations
    0064/0065. Signed-off issued documents (receipts, leaving
    certificates) with QR verification token, public zero-PII
    verification route `GET /v/:token`, 410 Gone for revoked.
13. **Offline sync** — `backend/internal/sync`. Device enrolment, push/pull
    of offline queues, conflict list and resolution; CBC service writes
    with `sync_id` idempotency and optimistic version locking.
14. **Customization** — `backend/internal/customization`. Tenant-owned
    learning areas (electives), transport zones (tiered day-scholar
    routes), `admin` in-kind settings.
15. **Audit** — `backend/internal/audit` + partitioned `audit_events` and
    `audit_log`; platform audit view; append-only enforcement
    (migration 0012); state-transition audit (0033).

## How the features interact (high level)

- **Onboarding → everything**: platform setup seeds calendar, structure,
  finance (standard Kenyan fee categories, payment channels, ledger chart
  of accounts), then hands off to the school admin via the wizard.
- **Assessment → reports**: assessment results feed report runs and
  report cards; report cards can be sealed into issued documents.
- **Finance ↔ M-Pesa**: invoices are matched to M-Pesa receipts by
  admission number in `bill_ref_number`; unmatched money lands in the
  holding tank, resolved by bursars; every allocation writes the
  immutable `payment_ledger` and double-entry journal.
- **Comms ↔ finance**: arrears reminders and receipts are queued as
  outbound messages drained by the outbox/SMS workers, honoring opt-outs.
- **Platform ↔ every tenant route**: suspension gate and impersonation
  read-only mode are enforced in middleware before any handler runs.
---

# 2. Mid-Level Technical Notes
# Part 02 — Architecture

## System architecture (Mermaid)

```mermaid
graph TD
  Browser["Browser / PWA (React SPA)"]
  Caddy["Caddy reverse proxy\n(TLS, rate-limit header, /v/:token)"]
  PgBouncer["PgBouncer\ntransaction pool :6432"]
  API["Go / Gin API\n:8080\nbackend/cmd/api/server.go"]
  PG["PostgreSQL 18\n(RLS enforced)"]
  Redis["Redis\n(rate limits, idempotency,\nOTP, tenant status)"]
  Workers["Background workers\n• Allocation (15s)\n• STK pusher (10s)\n• Outbox/SMS (2s)\n• SMS outbound (15s)"]
  Daraja["Safaricom Daraja API\n(STK push + OAuth)"]
  SMTP["Email (SMTP)"]
  SMS["SMS provider"]

  Browser -->|HTTPS| Caddy
  Caddy -->|HTTP| API
  API --> PgBouncer
  PgBouncer --> PG
  API --> Redis
  Workers --> PgBouncer
  Workers --> Daraja
  Workers --> SMS
  Daraja -->|webhook callback| Caddy
  API --> SMTP
  API --> SMS
```

## Request lifecycle (middleware chain)

Every HTTP request traverses the following middleware stack (registered in
`backend/cmd/api/server.go`):

1. `gin.Recovery()` — panic-safe.
2. `RequestIDMiddleware()` — generates or propagates `X-Request-ID`.
3. `RequestLogger()` — structured JSON logs (tenant_id, route, latency).
4. `MetricsMiddleware()` — Prometheus counters.
5. `SecurityHeaders()` — HSTS, CSP, X-Frame-Options etc.
6. `CORS()` — single allowed origin from `CORS_ALLOWED_ORIGIN` env.
7. `BodyLimit(2MB)` — rejects payloads above 2 MiB.
8. `TenantContextMiddleware(jwtManager, database)` — extracts and verifies
   JWT (bearer header or `access_token` HttpOnly cookie + CSRF check),
   writes `tenant_id`, `user_id`, `roles` into the gin context. Stale
   cookie on session-establishing paths (`/auth/login`, `/auth/refresh`,
   `/auth/invite/accept`) is treated as "no session" rather than 401.
9. `TenantTxMiddleware(db, redis)` — if a tenant_id is set:
   a. Checks tenant suspension status (Redis L1 → process-local L2 → DB).
      Returns 403 for `SUSPENDED` tenants.
   b. Opens a `sqlx.Tx` via PgBouncer.
   c. `SELECT set_config('app.current_tenant_id', $1, true)` — activates
      per-transaction RLS.
   d. For platform admins: also sets `app.current_user_role = 'SAAS_ADMIN'`.
   e. For read-only impersonation tokens: `SET TRANSACTION READ ONLY`.
   f. After handler returns: commits on success (status < 400, no errors),
      rolls back otherwise.
   g. The transaction is stored in context (via `WithTx`) and in the gin
      context (`"tx"`) so handlers retrieve it with `TxFromGin(c)`.
10. `IdempotencyMiddleware(redis)` — POST/PUT/PATCH/DELETE requests carrying
    `X-Idempotency-Key` are replay-protected (24h Redis TTL). Oversized
    responses (>64KB) are streamed without caching.
11. `CaptureBodyMiddleware()` + `CacheControlMiddleware()` — buffers GET
    responses to compute ETag and answer `If-None-Match` with 304.
12. Per-route: `RequireAuthGin(jwtManager)` and `RequireRole(roles...)` for
    authenticated groups.
13. Redis rate limiters:
    - Global tenant limiter: 600 req/min per tenant (or IP if anonymous),
      skipped on `/health`, `/health/ready`, `/metrics`, `/webhooks/*`.
    - Auth limiter: 600 req/min per client IP on `/api/v1/auth/*`.
    - Sealed-doc limiter: 120 req/min per IP on `GET /v/:token`.

## Tenant isolation model

RLS is the last line; two additional guards sit before it:

1. **TenantTxMiddleware** sets `app.current_tenant_id` transaction-locally
   (`true` = session-local scope; can't survive COMMIT to the next request
   on a pooled connection).
2. **Handlers** still keep explicit `WHERE tenant_id = $n` predicates as
   defence-in-depth.
3. **RLS policies** (`<table>_isolation`): `tenant_id = current_tenant_id()`.
   FORCE ROW LEVEL SECURITY added in migration 0009 makes the table owner
   also subject to the policies. Worker sessions bypass with `SET LOCAL
   app.worker = 'on'`.
4. **Platform admin bypass**: migrations 0028/0030 add
   `platform_admin_bypass` policies keyed on
   `current_setting('app.current_user_role','true') IN ('SAAS_ADMIN','SUPER_ADMIN')`.

Important: `SET LOCAL` does not accept bind parameters in PostgreSQL, so
`set_config('app.current_tenant_id', $1, true)` is used throughout.
Backups must run as a `BYPASSRLS` superuser (not as the app role).

## Background workers

All workers start in `server.go`'s `Run()` function and share a
`context.WithCancel` context cancelled on shutdown signal. They run as
goroutines; there is no worker framework.

### Allocation worker (`backend/internal/finance/allocation_worker.go`)
- Interval: 15 seconds.
- Picks up `mpesa_inbox` rows with `status = 'PENDING'` via `FOR UPDATE
  SKIP LOCKED` (batch 20).
- Sets tenant context per row (`set_config`), matches by `bill_ref_number`
  (admission number), applies payments to oldest outstanding invoices via
  the invoice FSM, writes `payment_ledger` entries (immutable).
- Marks rows `PROCESSED` or `FAILED` with `retry_count++`.

### STK pusher (inlined in `server.go` ~line 192)
- Interval: 10 seconds.
- Picks up `mpesa_stk_requests` with `status = 'PENDING'` and no
  `checkout_request_id` (batch 25, `FOR UPDATE SKIP LOCKED`).
- Claims rows as `SENDING` inside a transaction, then **commits before
  calling Daraja** (no HTTP-in-tx).
- Calls `daraja.MpesaService.InitiateSTKPush`, updates the row with
  `checkout_request_id` / error in a fresh short transaction with tenant
  context.

### Outbox dispatcher (`backend/cmd/api/outbox_dispatcher.go` +
`backend/internal/outbox/worker.go`)
- Interval: 2 seconds.
- Reads `outbox` table (`status IN ('PENDING','FAILED')` and
  `attempt_count < 5`) with `FOR UPDATE SKIP LOCKED`.
- Claims batch with a 2-minute `next_attempt_at` lease (prevents duplicate
  dispatch on worker crash).
- Dispatches outside transaction, records `DELIVERED` or increments
  `attempt_count` with exponential backoff.

### SMS outbound dispatcher (inlined in `server.go` ~line 383)
- Interval: 15 seconds.
- Reads `outbound_messages` where `status = 'QUEUED'` and `channel = 'SMS'`
  (batch 50, `FOR UPDATE SKIP LOCKED`).
- Marks claimed rows `SENDING`, commits, then sends outside transaction.
- Respects opt-outs (checks `opt_outs` joined to `guardians` and `users` by
  phone number before dispatch).
- Sets `status = 'SENT'`, `'FAILED'`, or `'SKIPPED'` (opted out).

## Auth and JWT

- `JWTManager` (`backend/internal/auth/jwt.go`): HMAC-SHA256 signed JWTs,
  issuer `skulapp`, audience `skulapp-api`.
  - Access token: 15-minute TTL, claims include `user_id`, `tenant_id`,
    `roles[]`, `token_type: "access"`, optional `read_only: true`.
  - Refresh token: 30-day TTL, claims include `token_type: "refresh"`.
- `ParseAccessToken`: checks `Authorization: Bearer` header first; falls
  back to HttpOnly `access_token` cookie.
- Cookie mode uses a separate `X-CSRF-Token` header (double-submit pattern,
  checked in `TenantContextMiddleware` for unsafe methods on non-
  session-establishing paths).
- OTP: `backend/internal/auth/otp.go` — time-limited 6-digit codes delivered
  via SMS (stdout in dev).
- Refresh: `backend/internal/auth/refresh.go` — rotates refresh token,
  invalidates old one via Redis blocklist.
- Password reset: OTP path, security-questions path, platform-admin
  support-code path.
- Invites: `backend/internal/auth/` — token stored in `invite_tokens`;
  `POST /auth/invite/accept` creates/links user and returns token pair.
- Tenant switch: a user with memberships in multiple tenants can call
  `POST /auth/tenant/switch` to get a new token pair scoped to a different
  tenant.

## Migrations and versioning

- Runner: `backend/cmd/migrate/main.go`. Applies `*.sql` files in the root
  `migrations/` directory in lexical order inside individual transactions.
- Records each applied file in `schema_migrations(filename, checksum,
  applied_at)`; editing an applied file aborts the run.
- Advisory lock prevents concurrent migrators.
- `repairedChecksums` map in `backend/cmd/migrate/main.go`: files that had to be corrected in
  place have their old checksums whitelisted for adoption (checksum is
  updated, file not re-applied).
- `-seed` flag applies `migrations/seed/*.sql` for demo data.
- `-baseline` records `0001_baseline.sql` as applied without running it
  (only for databases created from that baseline before the checksummed
  runner existed).
---

# 3. Deep Reference
# Part 03 — Backend Domain Packages and Route Map

## Package inventory (all 44 `backend/internal/*` packages + supporting)

Each entry: package path | constructor pattern | primary responsibility

| Package | Key types / entry-points | Purpose |
|---|---|---|
| `academic` | `NewService`, `NewHandler` | Year-end learner promotion/rollover (`/academic/rollover`) |
| `admin` | `NewService`, `NewHandler` | In-kind settings catalog (`/admin/settings`) |
| `assessment` | `NewService`, `NewHandler` | CBC assessment events, results, weighting profiles, moderation; routes `/assessment/*` |
| `attendance` | `NewService`, `NewHandler` | Registers, marks, RFID gate devices/tags/events, parent attendance; `/attendance/*`, `/gate/*`, `/parent/attendance` |
| `audit` | `NewService`, `NewHandler` | `audit_events` (partitioned), `audit_log`; `GET /audit/logs` |
| `auth` | `NewAuthService`, `NewHandler`, `NewJWTManager`, `InitResetLimiters` | JWT, OTP, password reset/recovery, invites, tenant switch, me routes |
| `calendar` | `NewService`, `NewHandler` | Academic years, terms, exam windows; `/calendar/*` |
| `cbc` | `NewService` | CBC batch assessment insert with sync_id dedup + optimistic locking; consumed by `backend/internal/handlers/handlers.go` (legacy HTTP layer) |
| `comms` | `NewService`, `NewHandler` | Message templates, broadcasts, outbound messages, opt-outs; `/comms/*`, `/notices/parent` |
| `compliance` | `NewService`, `NewHandler` | Consent notices/records, access logs, DSR requests, breach register, retention policies, DPIA; `/compliance/*` |
| `config` | `Load()` | Reads env vars into `Config` struct (db URL, JWT key, SMTP, Redis URL, M-Pesa keys, etc.) |
| `curriculum` | `NewService`, `NewHandler` | KICD curriculum versions, learning areas, strands, sub-strands, tenant curriculum pin; `/curriculum/*` |
| `customization` | `NewService`, `NewHandler` | Tenant-owned learning areas, transport zones; mounted under `/curriculum/tenant-areas`, `/transport/*` |
| `daraja` | `NewMpesaService` | Safaricom Daraja OAuth token cache, STK Push HTTP call, callback parsing; `backend/internal/daraja/stk.go`, `mpesa.go` |
| `database` | (legacy) | Old database connection and migrate helpers used by legacy `handlers/`; not wired into main server |
| `db` | `Connect`, `DB`, `Tx`, `BeginTenantTx`, `BeginReadTx`, `WithTenant`, `DoWithRetry` | sqlx connection pool, circuit breaker, retry, `set_config` helpers, middleware tx injection |
| `email` | `Init`, `Send` | SMTP sender (or dev no-op) |
| `finance` | `NewService`, `NewHandler`, `NewMpesaHandler`, `NewAllocationWorker` | Fee categories/structures, invoices (FSM), payments, allocations, credits, adjustments, refunds, receipt sequences, capitation, reconciliation, M-Pesa events; `/finance/*` |
| `grading` | `NewHandler` | 4-band/8-point grading settings and levels; `/grading/*` |
| `handlers` | `NewAPIHandlers` | Legacy net/http handler aggregate (pre-Gin); wires `cbc`, `daraja`, `mpesa` for older routes; not registered in current server.go |
| `holdingtank` | `NewService`, `NewHandler` | `mpesa_holding_tank` unmatched M-Pesa payments; `delegated_entry_tokens` for kiosk; `/holding-tank/*`, `/delegated-tokens/*` |
| `imports` | `NewService`, `NewHandler` | Bulk CSV learner import with dry-run preview; `/imports/learners` |
| `inkind` | `NewService`, `NewHandler` | In-kind items, rates, intakes (void-able), inventory lots; `/inkind/*` |
| `kitchen` | `NewService`, `NewHandler` | Recipes and stock requisitions; `/kitchen/*` |
| `knec` | `NewService`, `NewHandler` | KNEC rule catalog, submission status, export batches, national results import; `/knec/*` |
| `learner` | `NewService`, `NewHandler` | Learners CRUD, termination, guardians directory and linking; `/learners/*`, `/guardians/*` |
| `ledger` | `chart.go` | Seeded chart of accounts constants referenced by platform onboarding |
| `middleware` | (all) | Complete middleware stack (see Part 02) |
| `money` | `New`, `Add`, `Sub`, `StringFixed` | Exact decimal arithmetic via `shopspring/decimal`; prevents float rounding in finance |
| `mpesa` | (5 files) | Additional M-Pesa models/helpers (older layer, partially superseded by `finance.MpesaHandler`) |
| `notification` | (1 file) | Notification helper (thin wrapper) |
| `openingbalance` | `NewService`, `NewHandler` | Student fee arrears and opening stock batch entry; `/opening-balances/*` |
| `outbox` | `NewOutboxWorker`, `Dispatcher` | Transactional outbox with claim-then-dispatch, 2-min lease, 5-attempt backoff; `outbox` table |
| `platform` | `NewService`, `NewHandler` | Tenant registry, plans, subscriptions, usage, impersonation, exports, curriculum versions, KNEC tools, tenant setup workflow; `/platform/*` |
| `reports` | `NewService`, `NewHandler` | Report templates, runs, cards, PDF generation, comments, revisions; `/reports/*` |
| `school` | `NewService`, `NewHandler` | School profile, payment channels, finance settings; `/school/*` |
| `sealed` | `NewService`, `NewHandler` | Issued document sealing, `verify_public_document()` SQL function call; `GET /v/:token` (public, no auth) |
| `sms` | `NewSMSService` | SMS send abstraction (pluggable provider) |
| `staff` | `NewService`, `NewHandler` | Staff CRUD with SMS invite; `/staff/*` |
| `structure` | `NewService`, `NewHandler` | Grades, streams, class groups, teaching assignments, rollover; `/structure/*` |
| `sync` | `NewService`, `NewHandler` | Offline queue push/pull, conflict list/resolution, device enrol/revoke/list; `/sync/*` |
| `validation` | (5 files) | Input validation helpers shared by finance, platform, wizard |
| `valueledger` | `NewService`, `NewHandler` | Double-entry value metrics (revenue, expenses, net, outstanding fees, inventory); `GET /value-ledger/metrics` |
| `wizard` | `NewService`, `NewHandler` | Onboarding wizard state (upsert/get `wizard_state`); `/wizard/state` |

## Route map summary

All tenant-scoped routes are under `/api/v1/`. Auth routes are rate-limited
per client IP; all others are tenant-rate-limited (600/min).

```
PUBLIC (no JWT required)
  POST /webhooks/mpesa/c2b          finance.MpesaHandler.HandleC2BConfirmation
  POST /webhooks/mpesa/stk          finance.MpesaHandler.HandleSTKCallback
  GET  /v/:token                    sealed.Handler.VerifyDocument  (rate-limited 120/min)
  GET  /health                      liveness
  GET  /health/ready                readiness (Postgres + Redis)
  GET  /metrics                     Prometheus (METRICS_TOKEN bearer)

AUTH  /api/v1/auth/*                (rate-limited 600/min by IP)
  POST /auth/login                  Login (email+password or phone+OTP)
  POST /auth/otp/request            Request OTP
  POST /auth/otp/verify             Verify OTP
  POST /auth/password/reset/request       Email-based reset request
  POST /auth/password/reset/confirm       Confirm email token
  POST /auth/password/reset               OTP-based reset
  GET  /auth/recovery/questions           Security question catalog
  POST /auth/password/reset/questions     Check if user has security questions
  POST /auth/password/reset/answers       Reset with security question answers
  POST /auth/password/reset/assistance    Request platform admin code
  POST /auth/password/reset/code          Reset with support code
  POST /auth/refresh                 Rotate refresh token
  POST /auth/logout                  Invalidate refresh token
  POST /auth/tenant/switch           Multi-tenant session switch
  POST /auth/parent/activate         Activate parent portal account
  POST /auth/invite/accept           Accept staff invite

ME    /api/v1/me/*                   (JWT required)
  GET  /me                           Get own profile
  PATCH /me                          Update profile
  GET  /me/security-questions        Get own security questions
  PUT  /me/security-questions        Set own security questions
  GET  /me/linked-learners           Guardians: children list
  GET  /me/memberships               Multi-tenant membership list

SCHOOL /api/v1/school/*
  GET  /school                       School profile
  PATCH /school                      [ADMIN] Update school profile
  GET  /school/integrations/channels Payment channels
  POST /school/integrations/channels [FINANCE] Create payment channel
  GET  /school/finance-settings      Finance settings
  PUT  /school/finance-settings      [FINANCE] Update finance settings

CALENDAR /api/v1/calendar/*
  GET  /calendar/years               Academic years
  POST /calendar/years               [ADMIN] Create year
  GET  /calendar/terms               Terms
  POST /calendar/terms               [ADMIN] Create term
  GET  /calendar/exam-windows        Exam windows
  POST /calendar/exam-windows        [ADMIN] Create exam window

STAFF /api/v1/staff/*
  GET  /staff                        [ADMINISTRATION] List staff
  POST /staff                        [ADMIN] Create (with SMS invite)
  PATCH /staff/:id                   [ADMIN] Update
  DELETE /staff/:id                  [ADMIN] Delete

GUARDIANS /api/v1/guardians/*
  GET  /guardians                    [ADMIN] List
  POST /guardians                    [ADMIN] Create

LEARNERS /api/v1/learners/*
  GET  /learners                     [ACADEMIC] List
  POST /learners                     [ADMIN] Create
  GET  /learners/:id                 [ACADEMIC] Get
  PATCH /learners/:id                [ADMIN] Update
  POST /learners/termination         [ADMIN] Terminate batch
  GET  /learners/:id/guardians       [ACADEMIC] List linked guardians
  POST /learners/:id/guardians       [ADMIN] Link guardian
  DELETE /learners/:id/guardians/:gid [ADMIN] Unlink guardian

CURRICULUM /api/v1/curriculum/*
  GET  /curriculum/versions          KICD versions
  GET  /curriculum/versions/:id      KICD version detail
  GET  /curriculum/areas             Learning areas
  GET  /curriculum/strands           Strands
  GET  /curriculum/sub-strands       Sub-strands
  GET  /curriculum/pin               Tenant's locked curriculum version
  POST /curriculum/pin               [ADMIN] Set curriculum version pin
  GET  /curriculum/tenant-areas      School's elective areas
  POST /curriculum/tenant-areas      [ADMIN] Create elective area
  PATCH /curriculum/tenant-areas/:id [ADMIN] Update
  DELETE /curriculum/tenant-areas/:id [ADMIN] Delete

TRANSPORT /api/v1/transport/*
  GET  /transport/zones              [ACADEMIC] List zones
  POST /transport/zones              [ADMIN] Create
  PATCH /transport/zones/:id         [ADMIN] Update
  DELETE /transport/zones/:id        [ADMIN] Delete

ASSESSMENT /api/v1/assessment/*
  GET  /assessment/events            [ACADEMIC] List events
  GET  /assessment/events/:id        [ACADEMIC] Get event
  POST /assessment/events            [ADMIN] Create event
  PATCH /assessment/events/:id       [ADMIN] Update event
  GET  /assessment/events/:id/grid   [ACADEMIC] Event grid
  GET  /assessment/results           [ACADEMIC] List results
  GET  /assessment/results/:id       [ACADEMIC] Get result
  POST /assessment/results           [ACADEMIC] Upsert result
  POST /assessment/results/batch     [ACADEMIC] Batch upsert
  POST /assessment/results/:id/reopen [ACADEMIC] Reopen
  POST /assessment/results/competency [ACADEMIC] Upsert competency
  POST /assessment/results/evidence  [ACADEMIC] Create evidence
  POST /assessment/learners/:id/remarks [ACADEMIC] Upsert learner remark
  GET  /assessment/moderation-queue  [ACADEMIC] Moderation queue
  POST /assessment/moderation        [ADMIN] Moderate results
  GET  /assessment/weighting-profiles [ACADEMIC] Weighting profiles

KNEC /api/v1/knec/*
  GET/POST /knec/tools               KNEC rule catalog
  GET      /knec/submissions         Submission status
  GET      /knec/exports             Export batches
  GET      /knec/results             National results
  POST     /knec/results/import      [ADMIN] Import national results

GRADING /api/v1/grading/*
  GET  /grading/settings             [ACADEMIC] Get settings
  GET  /grading/levels               [ACADEMIC] List levels
  PATCH /grading/settings            [ADMIN] Update settings

REPORTS /api/v1/reports/*
  GET/POST /reports/templates        Report templates
  GET/POST /reports/runs             Report runs
  GET      /reports/cards            [ACADEMIC+PARENT] List report cards
  GET      /reports/cards/:id        [ACADEMIC+PARENT] Get card
  GET      /reports/cards/:id/pdf    [ACADEMIC+PARENT] PDF download
  GET/POST /reports/cards/:id/comments Comments
  GET      /reports/cards/:id/revisions Revisions
  GET      /reports/runs/:id         [ACADEMIC] Get run
  POST     /reports/runs/:id/publish [ADMIN] Publish
  PUT      /reports/cards/:id/head-comment [ACADEMIC] Head comment

FINANCE /api/v1/finance/*
  (see server.go lines ~710–810 for full list)
  Fee categories, fee structures, learner fee options,
  invoices + lines, payments + allocate, credits, adjustments, refunds,
  receipt sequences, bank accounts, capitation receipts,
  reconciliation runs, invoice runs, arrears + reminders, statements,
  dashboard, M-Pesa events (reconcile/resolve), M-Pesa transactions,
  STK requests, holding tank, delegated tokens,
  parent fee/payment/STK routes, value-ledger metrics, opening balances.

ATTENDANCE /api/v1/attendance/*
  GET/POST /attendance/registers     [ACADEMIC]
  PATCH/DELETE /attendance/registers/:id [ACADEMIC]
  GET /attendance/registers/:id/summary [ACADEMIC]
  GET/POST/PATCH /attendance/marks   [ACADEMIC]
  POST /attendance/marks/batch       [ACADEMIC] Batch upsert

GATE /api/v1/gate/*
  GET/PUT  /gate/policy              [ADMIN]
  GET/POST /gate/devices             [ADMIN]
  GET/POST /gate/tags                [ADMIN]
  POST     /gate/tags/:id/deactivate [ADMIN]
  GET/POST /gate/events              [ADMIN]
  POST     /gate/override            [ADMIN]
  POST     /gate/scan                [ALL_STAFF]

COMMS /api/v1/comms/*
  GET/POST/PATCH/DELETE /comms/templates, /comms/broadcasts, /comms/messages, /comms/opt-outs

COMPLIANCE /api/v1/compliance/*
  Full CRUD for consent notices/records, DSR requests, breach register,
  retention policies, DPIA, access logs, compliance summary.

WIZARD /api/v1/wizard/*
  GET  /wizard/state                 Get draft state
  PUT  /wizard/state                 Upsert draft state

PLATFORM /api/v1/platform/*  (SAAS_ADMIN / SUPER_ADMIN only)
  Tenants CRUD + status, plans, subscriptions, invoices, usage, exports,
  integrations, audit, impersonations, curriculum versions, weighting
  profiles, KNEC tools, tenant setup workflow, password assistance.

STRUCTURE /api/v1/structure/*
  Grades, streams, class groups, teaching assignments, class-group rollover.

ACADEMIC /api/v1/academic/*
  POST /academic/rollover            [ADMIN] Year-end rollover

IMPORTS /api/v1/imports/*
  POST /imports/learners             [ADMIN] Bulk CSV import

SYNC /api/v1/sync/*
  POST /sync/push, GET /sync/pull, GET/POST /sync/conflicts,
  POST /sync/devices/enroll, GET /sync/devices, POST /sync/devices/:id/revoke,
  GET /sync/log

INKIND /api/v1/inkind/*
  Items, rates, intakes (void-able)

KITCHEN /api/v1/kitchen/*
  Recipes, requisitions, process requisition

ADMIN /api/v1/admin/*
  GET/PUT /admin/settings            In-kind settings

AUDIT /api/v1/audit/*
  GET /audit/logs                    [ADMIN] Audit log

PARENT /api/v1/parent/* + /api/v1/notices/parent
  Attendance read, notice feed
```
# Part 04 — Data Model

## Conventions

- **IDs**: UUID PKs via `gen_random_uuid()` (`pgcrypto`).
- **Tenancy**: `tenant_id varchar(50) NOT NULL` on every tenant-scoped table,
  with a CHECK constraint (`NOT VALID` + `VALIDATE` pattern for zero-downtime).
- **Money**: `numeric(12,2)`, never float.
- **Timestamps**: `timestamptz` with `CURRENT_TIMESTAMP` defaults.
- **RLS**: every tenant table gets `ENABLE ROW LEVEL SECURITY` +
  `<table>_isolation` policy (`tenant_id = current_tenant_id()`); migration
  `0009_force_rls.sql` adds `FORCE ROW LEVEL SECURITY`; `0060` enrolls every
  remaining table.
- **Idempotency**: partial unique indexes for replay-prone rows:
  `(tenant_id, client_uuid)` on `attendance_marks`, `assessment_results`;
  `(tenant_id, trans_id)` on `mpesa_inbox`; `(tenant_id, mpesa_trans_id)`
  on `payments`.
- **Partitioning**: `audit_events` is `PARTITION BY RANGE (created_at)`
  (monthly partitions, e.g. `audit_events_y2026m10`).

## Entity-relationship diagram (Mermaid)

Derived from `migrations/0001_baseline.sql` and migrations 0003–0065.
Core domain only; every table also carries `tenant_id`.

```mermaid
erDiagram
  users ||--o{ tenant_memberships : "has"
  schools ||--o{ tenant_memberships : "employs"
  users ||--o{ guardians : "may be"
  learners ||--o{ learner_guardians : ""
  guardians ||--o{ learner_guardians : ""
  learners ||--o{ enrolments : "enrols"
  class_groups ||--o{ enrolments : "has"
  grades ||--o{ class_groups : ""
  streams ||--o{ class_groups : ""
  academic_years ||--o{ terms : "contains"
  learners ||--o{ invoices : "billed"
  fee_categories ||--o{ fee_structures : "priced by"
  invoices ||--o{ invoice_lines : "lines"
  invoices ||--o{ payment_allocations : "allocated from"
  payments ||--o{ payment_allocations : "allocated to"
  learners ||--o{ payments : "pays for"
  mpesa_inbox ||--o{ payment_ledger : "allocated by worker"
  learners ||--o{ payment_ledger : "forensic record"
  invoices ||--o{ payment_ledger : "forensic record"
  mpesa_holding_tank ||--o| payments : "resolved to"
  journal_entries ||--o{ journal_lines : "double entry"
  ledger_accounts ||--o{ journal_lines : "posted to"
  learners ||--o{ attendance_registers : "present in"
  attendance_registers ||--o{ attendance_marks : ""
  learners ||--o{ assessment_results : "assessed"
  assessment_events ||--o{ assessment_results : "produces"
  curriculum_versions ||--o{ learning_areas : ""
  learning_areas ||--o{ strands : ""
  strands ||--o{ sub_strands : ""
  learners ||--o{ report_cards : "reported on"
  report_runs ||--o{ report_cards : "generates"
  learners ||--o{ issued_documents : "sealed for"
  invoices ||--o| issued_documents : "may link"
  payments ||--o| issued_documents : "may link"
  schools ||--o{ school_payment_channels : "configured"
  learners ||--o{ rfid_tags : "wears"
  gate_events }o--|| rfid_tags : "scanned"
  outbox ||--o{ outbound_messages : "fan-out"
  users ||--o{ opt_outs : "opts out"
  inkind_items ||--o{ inkind_rates : "priced"
  inkind_items ||--o{ inkind_intakes : "received"
  kitchen_recipes ||--o{ kitchen_requisitions : "used by"
```

## Table groups

### Tenancy and identity (migrations 0000, 0001, 0021, 0042)
- `users` (PK `user_id`), `schools` (PK `tenant_id`), `tenant_memberships`
  (user ↔ tenant with `role`), `staff_profiles` (migration 0042,
  tenant-scoped), `refresh_tokens`, `password_reset_tokens`, `invite_tokens`
  (0022), `otp_challenges`, `login_attempts`, `impersonation_sessions`,
  `guardian_claim_codes`, `devices` (offline sync devices), `opt_outs`,
  `platform_tenant_onboarding` (0021), `plans` (seeded 0029: BASIC 0 /
  STANDARD 9900 / ENTERPRISE 24900), `subscriptions`, `platform_invoices`.

### Learner and academic (0001, 0018, 0040)
- `learners` (unique `(tenant_id, admission_number)` per 0040),
  `learner_status_history`, `learner_remarks`, `learner_guardians`,
  `guardians`, `enrolments`, `class_groups`, `grades`, `streams`,
  `academic_years`, `terms`, `exam_windows`, `node_mappings`.

### Curriculum and assessment (0046, 0047, 0048, 0034)
- `curriculum_versions`, `learning_areas`, `strands`, `sub_strands`,
  `assessment_events`, `assessment_results` (with `client_uuid` idempotency
  and `version` optimistic lock per 0034/0045),
  `assessment_result_history`, `competency_ratings`, `evidence_files`,
  `weighting_profiles`, `knec_tools`, `knec_submission_status`,
  `knec_export_batches`, 8-point CBC levels (0048: BE2..EE1).

### Finance (0001, 0003, 0008, 0038, 0055, 0059, 0061)
- `fee_categories` (global defaults + tenant-owned), `fee_structures`,
  `learner_fee_options`, `invoices` (FSM: DRAFT → ISSUED →
  PARTIALLY_PAID/PAID/OVERDUE/VOID), `invoice_lines`, `payments`
  (idempotent on `(tenant_id, mpesa_trans_id)`), `payment_allocations`
  (unique per `(payment_id, invoice_id)` per 0038), `credits`,
  `adjustments`, `refunds`, `receipt_sequences` (unique per period, 0059),
  `bank_accounts`, `capitation_receipts`, `reconciliation_runs`,
  `school_payment_channels` (one active shortcode per school, 0008),
  `payment_ledger` (append-only forensic ledger, see Part 05),
  `mpesa_transactions`, `mpesa_stk_requests`.

### M-Pesa pipeline (0003, 0058, 0031)
- `mpesa_inbox` (durable webhook inbox; unique `(tenant_id, trans_id)`),
  `mpesa_holding_tank` (unmatched payments; aligned by 0058),
  `mpesa_c2b_events` (webhook facts table with masked MSISDN,
  `ingest_source`), `ledger_events`/`ledger_chain_state` (HMAC-SHA256
  hash chain), `delegated_entry_tokens`.

### Ledger (0013, 0032)
- `ledger_accounts` (chart of accounts; unique `(tenant_id, code)`),
  `journal_entries`, `journal_lines` (debit XOR credit CHECK),
  `chart_of_accounts` seeded per tenant (1010 Paybill Settlement,
  1200 A/R, 2100 Suspense, 4100 Fees Income).

### Comms and outbox (0006, 0024)
- `outbox` (with `next_attempt_at`, `last_error`), `outbound_messages`
  (idempotency keys per 0024), `message_templates`, `broadcasts`,
  `broadcast_recipients`, `email_log`, `delivery_receipts`.

### Compliance and audit (0012, 0033)
- `consent_notices`, `consent_records`, `access_logs`, `dsr_requests`,
  `breach_register`, `dpia_records`, `retention_policies`,
  `audit_events` (partitioned, immutable), `audit_log` (with request
  correlation per 0007).

### Sealed documents (0064, 0065)
- `issued_documents` (PK `doc_id`; `qr_verify_token`, `human_ref_code`,
  `frozen_snapshot` jsonb, `payload_hash` sha256, R2 object keys for
  sealed PDF and signature PNGs, `status` in
  APPROVED_UNRENDERED/SEALED/REVOKED), `document_signatories`,
  `sealed_document_audit`. Public verification via the
  `verify_public_document()` SECURITY DEFINER function (0064).

### Gate and kitchen (0049, 0015, 0016, 0014)
- `gate_devices`, `rfid_tags`, `gate_events`, `gate_policy`;
  `kitchen_recipes`, `kitchen_requisitions`, `inventory_lots`,
  `inkind_items`, `inkind_rates`, `inkind_intakes`.

## Migration history (61 files, 0000–0065)

Key milestones:

| Migration | What it introduced |
|---|---|
| 0000_core_tenancy_bootstrap | users/schools/memberships bootstrap |
| 0001_baseline | full canonical schema (see table groups above) |
| 0002/0009/0030/0060 | RLS hardening waves ending in FORCE RLS everywhere |
| 0003_mpesa_inbox | durable M-Pesa webhook inbox + payment idempotency |
| 0013/0032 | double-entry ledger; append-only `payment_ledger` trigger |
| 0017 | wizard_state |
| 0028 | platform_admin_bypass RLS policies |
| 0047 | KICD curriculum seed |
| 0048 | 8-point CBC performance levels |
| 0058 | holding tank schema alignment |
| 0064/0065 | sealed documents + public verification |

`migrations/archive/` holds the original `slice0`–`slice8` history and must
never be applied to a new database (it describes contradictory schema
generations). `migrations/optional/` holds opt-in hardening.
# Part 05 — M-Pesa Payments, Holding Tank, and Forensic Ledger

Grounding documents: `MPESA_FORENSIC_LEDGER_SPEC.md`,
`docs/mpesa-callback-durability-grounding.md`, `docs/RUNBOOK.md`,
`migrations/0003_mpesa_inbox.sql`, `migrations/0031_mpesa_ledger_hardening.sql`,
`migrations/0032_append_only_ledger_enforcement.sql`.

## Why the design is inbox-first

Safaricom Daraja callbacks are unsigned HTTP POSTs that get retried. The
system therefore persists every callback to a durable inbox table before
doing anything else, acknowledges Safaricom with 200, and lets a background
worker do the money-moving work. The unique `(tenant_id, trans_id)` key
makes a redelivered callback a no-op.

## Payment sequence (Mermaid)

```mermaid
sequenceDiagram
  participant P as Parent handset
  participant A as API
  participant D as Daraja
  participant DB as PostgreSQL
  participant W as Workers
  P->>A: POST /finance/parent/mpesa/stk-requests (invoice, amount)
  A->>DB: INSERT mpesa_stk_requests (status=PENDING)
  A-->>P: 202/200 (request accepted)
  W->>DB: claim PENDING rows (FOR UPDATE SKIP LOCKED), mark SENDING
  W->>D: InitiateSTKPush (OAuth cached, Password=base64(shortcode+passkey+ts))
  W->>DB: store checkout_request_id (separate short tx, tenant ctx set)
  D->>P: STK prompt on phone; user enters PIN
  D->>A: POST /webhooks/mpesa/stk (callback, token/IP auth)
  A->>DB: INSERT mpesa_inbox ON CONFLICT DO NOTHING (idempotent)
  A-->>D: 200 ResultCode:0 (ack within 15ms budget)
  W->>DB: allocation worker picks PENDING inbox row
  W->>DB: resolve learner by admission number (bill_ref_number)
  W->>DB: allocate across oldest invoices (FSM transition)
  W->>DB: INSERT payment_ledger + journal_lines (Dr 1010 / Cr 1200)
  W->>A: outbox event → SMS receipt to parent (opt-out honored)
```

## C2B (paybill) flow

`finance.MpesaHandler.HandleC2BConfirmation` (backend/internal/finance/mpesa_handler.go):

1. Constant-time compare of `X-MPESA-Signature-Token` header against
   `MPESA_WEBHOOK_SECRET` (server refuses to boot in production without
   `MPESA_WEBHOOK_TOKEN` or `MPESA_ALLOWED_IPS` — Daraja callbacks are
   unsigned, so token or IP allowlist is the only authentication).
2. Resolve tenant from `school_payment_channels` by
   `business_short_code` (never an "unknown" tenant fallback).
3. `INSERT INTO mpesa_inbox ... ON CONFLICT (tenant_id, trans_id) DO NOTHING`.
4. Ack 200 immediately.

The STK callback handler (`HandleSTKCallback`) resolves the tenant via the
`mpesa_stk_requests.checkout_request_id`, then on `ResultCode == 0` extracts
MpesaReceiptNumber/Amount/PhoneNumber from CallbackMetadata and inserts into
`mpesa_inbox` the same way, marking the STK request `COMPLETED` (or
`FAILED` on non-zero result codes).

## STK Push (backend/internal/daraja/stk.go)

- `GetOAuthToken` caches the Daraja OAuth token in memory, refreshed
  5 minutes before expiry.
- `InitiateSTKPush` reads `MPESA_SHORTCODE`, `MPESA_PASSKEY`,
  `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`,
  `MPESA_STK_CALLBACK_URL`, `MPESA_ENV` from the environment.
- Sandbox vs production base URL is chosen by `MPESA_ENV != "production"`.
- Amounts are normalized to validated decimal strings (never float)
  before `numeric(12,2)` storage.

## Allocation worker (backend/internal/finance/allocation_worker.go)

- 15s tick; batches of 20; `FOR UPDATE SKIP LOCKED`; per-row
  `set_config('app.current_tenant_id', tenant, true)`.
- Learner resolution by `bill_ref_number` (admission number).
- Invoice selection locked in `due_date ASC` order (deterministic
  deadlock avoidance), invoice FSM (`invoice_fsm.go`) validates each
  ISSUED → PARTIALLY_PAID → PAID transition with exact-decimal
  `money.Money` arithmetic.
- Every allocation writes an immutable `payment_ledger` row:
  `(tenant_id, inbox_id, receipt_number, student_id, invoice_id, amount,
  balance_before, balance_after, allocated_by='SYSTEM_WORKER')`.

## Holding tank (backend/internal/holdingtank)

- Rows in `mpesa_holding_tank` with `status='UNMATCHED'`.
- `List` (finance staff) and `Resolve` (finance staff): resolve posts a
  `payments` row (source MPESA, reference prefixed `TANK-`) and
  auto-allocates to the learner's oldest outstanding invoices via
  `payment_allocations`.
- Opt-in "unmatched payments" flow in
  `backend/internal/finance/mpesa_unmatched.go` moves unmatchable inbox
  rows to `UNMATCHED`; the runbook marks this flow intentionally
  unfinished (no sibling split, amount ceilings, or full audit
  commentary) and it must not be enabled in production as-is.
- `delegated_entry_tokens`: PIN + class-scoped tokens for kiosk/gate
  devices; create/list/revoke/validate endpoints.

## Forensic ledger

- `payment_ledger` is append-only: migration 0032 adds a
  `BEFORE UPDATE OR DELETE` trigger `prevent_ledger_mutation` that raises
  an exception; the amount CHECK allows negatives (compensating
  reversals) but never zero.
- `ledger_events` is hash-chained per tenant:
  `hash(n) = HMAC-SHA256(secret, seq(n) | prev_hash | CANON(event))`,
  with `ledger_chain_state.last_seq/last_hash` guarded by
  `SELECT ... FOR UPDATE` inside one transaction so concurrent ingests
  cannot fork the chain. The HMAC secret lives in `app_secrets`
  (or `LEDGER_HMAC_KEY` env in production).
- `GET /finance/ledger/verify` recomputes the entire chain from GENESIS
  and reports `{valid, depth, broke_at, chain_head.integrity}`.
- Double-entry: `ledger_accounts` (1010 M-Pesa Paybill Settlement,
  1200 A/R — Education, 2100 Suspense — Unallocated Receipts,
  4100 Tuition & Other Fees Income) and `journal_lines` with a
  debit-XOR-credit CHECK. Ingest with a match: Dr 1010 / Cr 1200;
  ingest unmatched: Dr 1010 / Cr 2100; resolve: Dr 2100 / Cr 1200.
- Orphan auto-resolver: ADM-number normalization on the bill reference
  (ADM8821 / ADM 0882 / adm-0882 all match) for exact hits; otherwise
  name-similarity (Levenshtein ≤ 28% edit distance over student and
  guardian name tokens) with a 40% threshold; top-5 ranked suggestions;
  below threshold it demands manual allocation rather than silently
  posting. Resolve is idempotency-guarded (second resolve → 409).

## Sealed documents and payment receipts

- `issued_documents` (migration 0065) seals a receipt/report with
  signatory PNGs and a sealed PDF (R2/S3 object keys), a
  `payload_hash`, and a 36-char `qr_verify_token`.
- `GET /v/:token` (public, 120 req/min per IP) calls the
  `verify_public_document()` SECURITY DEFINER function and returns a
  zero-PII `PublicDocument` (doc_id, tenant_id, doc_type,
  human_ref_code, status, sealed_at, revoked_at, reason). Revoked
  documents map to 410 Gone; unknown tokens to 404.

## Failure handling

- Safaricom retry → idempotent inbox insert.
- Worker crash mid-batch → rows still PENDING (SKIP LOCKED released on
  rollback).
- Duplicate STK request with same key → idempotency middleware replay
  (Redis).
- Unresolved tenant for shortcode → 400 to Safaricom (not persisted).
- Rate-limited callback path? No — `/webhooks/*` deliberately bypasses
  the tenant Redis limiter so a Redis outage cannot drop M-Pesa money.
# Part 06 — Frontend

## Stack and structure

- React 18 + TypeScript + Vite SPA (`frontend/`), entry
  `frontend/src/main.tsx`, router `frontend/src/App.tsx`.
- State: Zustand (`frontend/src/lib/authStore.ts` and feature stores).
- HTTP: Axios instance `api` in `frontend/src/lib/api.ts`
  (base `VITE_API_BASE` or `/api/v1`, `withCredentials: true`).
- i18n: i18next (`frontend/src/i18n/`, with key-coverage tests).
- PWA: service worker registration (`serviceWorkerRegistration.ts`),
  install prompt, update banner, offline sync banner.
- Tests: Vitest + jsdom (e.g. `FinancePaymentsPage.test.tsx`,
  `KioskPage.test.tsx`, `SaaSAdminDesk.test.tsx`).

## Session and auth on the client

- Session tokens live in HttpOnly cookies set by the backend; the
  `authStore` only mirrors `userId/tenantId/roles` in memory. A non-sensitive
  identity snapshot is cached in `localStorage` (`skulapp_session_v1`,
  30-day TTL) so an offline reload can still render and later flush the
  sync queue. The API re-authorizes every request server-side.
- `api.ts` request interceptor: echoes the `csrf_token` cookie into
  `X-CSRF-Token` on mutating requests (double-submit), sends
  `X-Client-Source` (PWA vs browser) telemetry header. Public paths
  (login, refresh, OTP, password reset, parent activate, invite accept)
  skip CSRF.
- Response interceptor: single-flight 401 refresh (one shared
  `refreshPromise`), up to 2 retries on network errors with linear
  backoff, hard logout only when the server explicitly rejects the
  refresh token (network errors keep the session for offline reads).
- Login page role router (`LoginPage.tsx`): SAAS_ADMIN/SUPER_ADMIN →
  `/platform/operations`; TEACHER → `/teacher/classes`; PARENT/GUARDIAN
  → `/parent`; otherwise `/dashboard`. Multi-membership users get a
  school picker stage and `POST /auth/tenant/switch`.

## Route/portal map (App.tsx)

Four layouts guard their own role families, mirroring
`backend/internal/middleware/roles.go` groups (kept in step via
`frontend/src/lib/roles.ts` — the comment there explicitly warns both
sides must match):

- `Layout` (school shell): dashboard, profile, school, gate admin,
  integrations, calendar, staff, learners, imports, structure,
  teaching allocation, curriculum, assessment, attendance, reports
  (+ print), knec, comms, compliance suite, and the finance suite
  (fee categories/structures, invoices, payments, mpesa,
  reconciliation, holding tank, credits, adjustments, refunds,
  capitation, receipt sequences, STK, statement).
- `ParentLayout` (PARENT/GUARDIAN): home, attendance, consents, fees,
  notices, progress, receipts, child.
- `TeacherLayout` (ACADEMIC_ROLES): classes, grading, attendance,
  progress, evidence, remarks, sync centre.
- `SaaSLayout` (SAAS_ADMIN/SUPER_ADMIN): desk, tenants, onboarding,
  tenant setup, curriculum configurator, subscriptions, integrations,
  impersonation, platform audit, operations centre.
- `/gate` kiosk (KioskPage, full-screen, outside shells).
- `/v/:token` public sealed-document verification
  (`frontend/src/features/sealed/PublicSealedDocument.tsx`, calls
  `fetchPublicSealedDocument` handling 404/410 shapes).
- Backwards-compatible route aliases (`/fees` → `/finance/invoices`,
  etc.) keep bookmarks and PWA shortcuts resolving.
- Dev-only demo screens: `/cbc-assessment` and `/bom-oversight`
  (`import.meta.env.DEV` only).

## Offline / sync

- `frontend/src/lib/offline.ts` + `frontend/src/offline/db.ts` +
  `frontend/src/offline/syncEngine.ts`:
  IndexedDB write queue. Optimistic writes land locally; a sync worker
  drains via `POST /sync/push` (idempotent, conflict-detecting, never
  overwrites silently), with `MAX_RETRIES = 5` and 2 s backoff base.
- Entities mapped: `/assessment/results` → `ASSESSMENT_RESULT`,
  `/attendance/marks` → `ATTENDANCE_MARK` (backend writes dedup on
  `client_uuid` / `sync_id`).
- Teacher `SyncCentrePage` surfaces queue state; the global
  `PWAOfflineSyncBanner` shows connectivity.

## Build and delivery

- `frontend/vite.config.ts`: manual vendor chunks (react, i18n, state,
  lucide), brotli+gzip precompression, lightningcss, es2018 target
  (modern Android Chrome), bundle visualizer, dev proxy with keep-alive
  agent.
- `frontend/nginx.conf`: SPA serving; Caddy in front adds immutable
  caching for hashed `/assets/*` and `no-cache` for `index.html`.
- PWA precache injection handled at build time.

## Key page → endpoint pairs

| Page | Backend endpoints |
|---|---|
| DashboardPage | `/me`, `/value-ledger/metrics`, dashboard aggregates |
| LearnersPage | `/learners`, `/learners/:id/guardians`, `/guardians` |
| FinanceInvoicesPage | `/finance/invoices`, `/finance/invoice-runs`, `/finance/fee-structures` |
| FinancePaymentsPage | `/finance/payments`, `/finance/payments/allocate`, `/finance/receipts/:id` |
| FinanceMpesaPage | `/finance/mpesa/events`, `/finance/mpesa/transactions`, `/finance/mpesa/events/:id/resolve` |
| FinanceSTKPage | `/finance/mpesa/stk-requests`, `/finance/mpesa/channels`, `/finance/mpesa/stk-requests/:id` |
| HoldingTankReconciliationPage | `/holding-tank`, `/holding-tank/:id/resolve`, `/delegated-tokens` |
| FinanceLearnerStatementPage | `/finance/learners/:id/statement`, `/finance/arrears` |
| ParentFeesPage | `/finance/parent/invoices`, `/finance/parent/payments` |
| Parent STK | `/finance/parent/mpesa/stk-requests`, `/finance/parent/mpesa/stk-requests/:id` |
| KioskPage | `/gate/scan`, `/delegated-tokens/validate` |
| CBCAssessment (dev demo) | `assessmentDb.js` (IndexedDB demo data) |
| ReportsPage / ReportCardPrint | `/reports/*`, `/reports/cards/:id/pdf` |
| SyncCentrePage | `/sync/push`, `/sync/pull`, `/sync/conflicts`, `/sync/devices` |
| SaaSAdminDesk + saas/* | `/platform/*` |
| Compliance pages | `/compliance/*` |
| Comms pages | `/comms/*` |
# Part 07 — Deployment and Operations

Grounding files: `infrastructure/docker/docker-compose.prod.yml`,
`infrastructure/docker/Caddyfile`, `infrastructure/docker/pgbouncer.ini`,
`scripts/deploy.sh`, `scripts/provision_production_server.sh`,
`docs/RUNBOOK.md`, `docs/MONITORING.md`, `docs/SLO.md`, `DBA_DESIGN.md`.

## Stack topology

```
Internet → Caddy (443, TLS, zstd/gzip) → {
  /assets/*  → web (Nginx :80, hashed assets, immutable cache)
  /api/*     → api (Go/Gin :8080)
  /webhooks/* → api
  /health*   → api
}
api → pgbouncer (:6432) → postgres (:5432)
api → redis (:6379)
postgres ← migrations (one-shot job)
```

All containers except Caddy are on the private `internal` Docker network.
Only Caddy publishes ports 80/443. The database and Redis never see
external traffic.

## Containers (docker-compose.prod.yml)

| Container | Image | Role |
|---|---|---|
| `postgres` | postgres:18-alpine | Primary DB, volume `pgdata` |
| `redis` | redis:7-alpine | Rate limits, OTP, idempotency; AOF enabled |
| `migrate` | skulapp-api (entrypoint `/migrate`) | One-shot migration runner |
| `api` | skulapp-api | Go/Gin API |
| `web` | skulapp-frontend (Nginx) | Static SPA files |
| `caddy` | caddy:2 | Reverse proxy, TLS (ACME) |
| `bootstrap` | skulapp-api (profile `tools`) | First admin creation |

## PgBouncer (`infrastructure/docker/pgbouncer.ini`)

- `pool_mode = transaction` — required for `SET LOCAL` to work correctly;
  each request's transaction starts and ends on the same underlying
  Postgres connection.
- `max_client_conn = 200`, `default_pool_size = 20`, `reserve_pool_size = 4`.
- `statement_timeout = 30000` ms, `idle_in_transaction_timeout = 600` s —
  match the application-level guards in `db.guardedConnector.Connect()`.

## Caddy (`infrastructure/docker/Caddyfile`)

- Automatic TLS via ACME (Let's Encrypt/ZeroSSL) for `{$DOMAIN}`.
- Security headers: `Strict-Transport-Security max-age=31536000`,
  `X-Content-Type-Options nosniff`, `X-Frame-Options DENY`,
  `Referrer-Policy no-referrer`.
- `/assets/*`: `Cache-Control public, max-age=31536000, immutable`
  (content-hashed Vite output).
- `index.html`: `no-cache, must-revalidate`.
- `/metrics` returns 404 from Caddy — Prometheus scrape must come from
  the internal network with the `METRICS_TOKEN` bearer.

## Deploy (`scripts/deploy.sh`)

Health-gated; requires `APP_VERSION`, `DOMAIN`, and `infrastructure/docker/.env.prod`:

1. `docker compose build --pull`.
2. Run `migrate` service (checksummed, advisory-locked runner).
3. `docker compose up -d --remove-orphans`.
4. Poll `https://$DOMAIN/health/ready` every 2s up to 60s.
5. If healthy: record `APP_VERSION` in `.deployed_version`.
6. If unhealthy: print last 100 API log lines; if a previous version
   is recorded, roll back by re-applying it and re-starting.

Migrations are forward-only. Take a backup before any deploy that adds
a migration. Rollback cannot undo DDL changes.

## Provision (`scripts/provision_production_server.sh`)

For a fresh Ubuntu/Debian VPS:
1. Install Docker and the Compose plugin.
2. UFW: allow SSH/80/443, block everything else.
3. Generate a fresh `.env.prod` with random Postgres password, JWT
   signing key, and encryption key (via `openssl rand -hex`).
4. Run `scripts/deploy.sh`.

## Observability

- `GET /health` — liveness, no dependencies.
- `GET /health/ready` — readiness (Postgres ping + Redis ping); returns
  503 with `dependency` field if either is down.
- `GET /metrics` — Prometheus text format; `METRICS_TOKEN` bearer
  required; blocked at Caddy for public traffic.
- Request logs: structured JSON on stdout, `request_id`, `tenant_id`,
  route, status, latency. All containers routed to stdout → collected
  by Compose logging driver.
- Caddy logs: JSON format on stdout.

## Backup and restore (scripts/)

- `scripts/backup.sh`: runs `pg_dump` via `DATABASE_URL` with `BACKUP_DIR`.
- `scripts/verify_backup.sh <dump>`: verifies checksum, then restores
  to a throwaway database.
- `scripts/restore.sh <dump>`: `pg_restore --clean --if-exists
  --single-transaction` after checksum check; stop API first.
- RPO/RTO targets (from `DBA_DESIGN.md`): payments/invoices RPO ≈ 0
  (synchronous standby on RDS), RTO ≤ 1h; other data RPO ≤ 15 min,
  RTO ≤ 4h; audit: RPO ≤ 24h, 7-year retention.
- Backups must run as `ADMIN_DATABASE_URL` with `BYPASSRLS` (the app
  role is a non-owner subject to FORCE RLS; `pg_dump` fails otherwise).

## SLO and monitoring (docs/SLO.md, docs/MONITORING.md)

- `docs/SLO.md` documents target SLOs (read by deployers).
- `docs/MONITORING.md` covers alert thresholds and runbook pointers.
- Key alerts: `/health/ready` returning non-200 (paging), Prometheus
  counter anomalies on 5xx, outbox backlog depth, M-Pesa unmatched
  payment age.

## Common operational tasks

| Situation | Action |
|---|---|
| DB down (503) | `docker compose logs --tail=200 postgres`; check disk (`df -h`); restart after clearing disk |
| Redis down | Restart; login/rate-limited routes fail closed until it recovers |
| M-Pesa callback failure | Check `mpesa_inbox` for `PENDING`/`FAILED` rows; verify shortcode in `school_payment_channels`; verify token header matches `MPESA_WEBHOOK_TOKEN` |
| Outbox backlog | `SELECT status, count(*) FROM outbox GROUP BY status`; fix consumer; set stuck rows `PENDING` with `next_attempt_at = now()` |
| Rotate JWT key | Update `JWT_SIGNING_KEY` in `.env.prod`, restart API; all sessions log out (expected) |
| Rotate encryption key | Take a backup first; write a re-encryption migration; never rotate casually |
| First admin on fresh DB | `docker compose run --rm bootstrap` |
| Run migrations only | `docker compose run --rm migrate` |
---

# 4. Feature-by-Feature Breakdown
# Part 08 — Feature Catalog (business purpose, endpoints, pages, interactions)

Format per feature: business purpose → backend entry points → frontend
pages → tables → side effects → interactions.

## 1. Authentication & tenancy
- **Purpose**: secure per-school sign-in with JWT cookies, multi-tenant
  membership, OTP phone login, and free password recovery (OTP, security
  questions, platform support codes).
- **Routes**: `/api/v1/auth/*` (login, otp, password reset x6 paths,
  refresh, logout, tenant/switch, parent/activate, invite/accept);
  `/api/v1/me/*`.
- **Pages**: LoginPage, OtpLoginPage, ForgotPasswordPage,
  ResetPasswordPage, SchoolPickerPage, InviteAcceptPage, ProfilePage.
- **Tables**: users, tenant_memberships, refresh_tokens,
  password_reset_tokens, invite_tokens, otp_challenges,
  login_attempts, security_questions/answers.
- **Side effects**: SMS/email OTP; audit events on login.
- **Interactions**: every route (tenant context + roles), wizard, sync.

## 2. SaaS platform administration
- **Purpose**: the vendor's console: tenant registry, plans and
  subscriptions, usage, tenant lifecycle (suspend/restore), audited
  impersonation, tenant onboarding/setup workflow, curriculum and KNEC
  reference data management.
- **Routes**: `/api/v1/platform/*`.
- **Pages**: saas/* (TenantRegistryPage, TenantOnboardingPage,
  TenantSetupPage, SubscriptionsPage, ImpersonationPage,
  PlatformAuditPage, OperationsCentrePage, CurriculumConfiguratorPage,
  IntegrationHealthPage) and SaaSAdminDesk.
- **Tables**: schools, plans (BASIC 0 / STANDARD 9,900 / ENTERPRISE
  24,900), subscriptions, platform_invoices,
  platform_tenant_onboarding, impersonation_sessions.
- **Side effects**: seeded fee categories, payment channel with token,
  chart of accounts, wizard state; impersonation mints a read-only
  `imp:true` JWT.
- **Interactions**: suspension gate blocks all tenant routes; setup
  drives calendar/structure/finance/staff invite steps.

## 3. Onboarding wizard
- **Purpose**: resumable guided school setup.
- **Routes**: `/wizard/state` GET/PUT.
- **Tables**: wizard_state (versioned drafts).
- **Interactions**: platform setup endpoints mutate the same journey;
  staff invite step calls the invite service.

## 4. Learner management
- **Purpose**: single source of truth for learners and guardians,
  admission numbers, class placement.
- **Routes**: `/learners/*`, `/guardians/*`, `/imports/learners`,
  `/academic/rollover`, `/structure/*`.
- **Pages**: LearnersPage, ImportLearnersPage, StructurePage,
  TeachingAllocationPage.
- **Tables**: learners, learner_guardians, guardians, enrolments,
  class_groups, grades, streams, import_batches/rows,
  learner_status_history.
- **Side effects**: CSV import dry-run then apply; rollover promotes
  learners; SMS invite on guardian creation.
- **Interactions**: finance (invoices per learner), attendance,
  assessment, reports, sealed documents.

## 5. CBC assessment & reporting
- **Purpose**: record competency-based assessment per KICD curriculum
  (learning areas → strands → sub-strands), 8-point performance levels,
  weight, moderate, and publish report cards.
- **Routes**: `/curriculum/*`, `/assessment/*`, `/grading/*`,
  `/knec/*`, `/reports/*`.
- **Pages**: CurriculumPage, AssessmentPage, KnecPage, ReportsPage,
  ReportCardPrint, teacher GradingGridPage, ClassProgressPage,
  EvidenceCapturePage, LearnerRemarksPage (plus dev-only
  CBCAssessment demo).
- **Tables**: curriculum_versions, learning_areas, strands,
  sub_strands, assessment_events, assessment_results (+history),
  competency_ratings, evidence_files, report_templates/runs/cards,
  knec_*.
- **Side effects**: report card PDF generation; KNEC export batches.
- **Interactions**: offline sync (client_uuid/sync_id dedup),
  moderation queue, sealed documents (certificates/receipts),
  parent progress page.

## 6. Attendance & gate
- **Purpose**: daily register; RFID/gate scanning for entry, policy and
  override; parents see attendance.
- **Routes**: `/attendance/*`, `/gate/*`, `/parent/attendance`.
- **Pages**: AttendancePage, teacher AttendanceRegisterPage,
  GateAdminPage, KioskPage, ParentAttendancePage.
- **Tables**: attendance_registers/marks, gate_devices, rfid_tags,
  gate_events.
- **Side effects**: parent notifications on events.
- **Interactions**: offline sync for marks; delegated tokens for
  kiosk.

## 7. Finance core
- **Purpose**: bill and collect school fees with exact-decimal money
  math, invoice lifecycle, receipts, arrears, statements.
- **Routes**: `/finance/*` (fee categories/structures/options,
  invoices, payments, allocate, credits, adjustments, refunds, invoice
  runs, arrears + reminders, statements, dashboard, receipt sequences,
  capitation, reconciliation, bank accounts), `/opening-balances/*`,
  `/value-ledger/metrics`, `/school/finance-settings`.
- **Pages**: the full `Finance*Page` family (13 pages).
- **Tables**: fee_categories, fee_structures, learner_fee_options,
  invoices/lines, payments, payment_allocations, credits, adjustments,
  refunds, receipt_sequences, capitation_receipts,
  reconciliation_runs, bank_accounts.
- **Side effects**: arrears reminder SMS/emails queued to outbox;
  receipt sealed documents.
- **Interactions**: M-Pesa pipeline, ledger, in-kind, comms.

## 8. M-Pesa payments
- **Purpose**: collect fees via Safaricom (STK push and C2B paybill)
  with durable inbox, worker allocation, holding tank for unmatched
  money, forensic audit.
- **Routes**: `/webhooks/mpesa/*`, `/finance/mpesa/*`,
  `/finance/parent/mpesa/*`, `/holding-tank/*`, `/delegated-tokens/*`.
- **Pages**: FinanceMpesaPage, FinanceSTKPage,
  HoldingTankReconciliationPage, ParentFeesPage (STK launch),
  UnallocatedMpesaModal, ThermalReceiptModal.
- **Tables**: mpesa_inbox, mpesa_transactions, mpesa_stk_requests,
  mpesa_holding_tank, mpesa_c2b_events, payment_ledger,
  delegated_entry_tokens, school_payment_channels.
- **Side effects**: SMS receipts, ledger chain events.
- **Interactions**: finance allocation, comms, sealed receipts.
  (Detail in Part 05.)

## 9. In-kind, kitchen, stock
- **Purpose**: track non-cash contributions (food, supplies), school
  kitchen requisitions, opening balances.
- **Routes**: `/inkind/*`, `/kitchen/*`, `/admin/settings`,
  `/opening-balances/*`.
- **Tables**: inkind_items/rates/intakes, kitchen_recipes,
  kitchen_requisitions, inventory_lots.
- **Interactions**: value ledger (inventory value), in-kind intakes
  create ledger entries (refuses without ledger rows — see
  `backend/internal/platform/onboarding.go` comment).

## 10. Communications
- **Purpose**: templates, broadcasts, single messages (SMS/email) with
  opt-out compliance.
- **Routes**: `/comms/*`, `/notices/parent`.
- **Pages**: CommsPage, CommsComposePage, ParentNoticesPage.
- **Tables**: message_templates, broadcasts, broadcast_recipients,
  outbound_messages, opt_outs, email_log, delivery_receipts, outbox.
- **Side effects**: SMS/email dispatch by workers; opt-out honored at
  dispatch time.
- **Interactions**: finance reminders, staff invites, gate/attendance
  notifications.

## 11. Compliance & data protection
- **Purpose**: Kenya Data Protection Act aligned controls: consent,
  DSRs, breach register, DPIA, retention, access logs.
- **Routes**: `/compliance/*`.
- **Pages**: CompliancePage, ConsentNoticesPage, DsrRequestsPage,
  BreachRegisterPage, RetentionPoliciesPage, DPIAPage,
  ParentConsentsPage.
- **Tables**: consent_notices/records, dsr_requests, breach_register,
  dpia_records, retention_policies, access_logs.

## 12. Sealed documents
- **Purpose**: tamper-evident, signatory-sealed receipts and
  certificates, publicly verifiable by QR with zero PII.
- **Routes**: `/v/:token` (public).
- **Pages**: PublicSealedDocument, OfficialDocumentWrapper.
- **Tables**: issued_documents (+signatories, audit).
- **Interactions**: finance receipts, report cards, gate (gate PIN
  codes).

## 13. Offline sync
- **Purpose**: teacher PWA works without connectivity; queue replays
  idempotently.
- **Routes**: `/sync/*`.
- **Pages**: SyncCentrePage, PWAOfflineSyncBanner.
- **Tables**: devices, sync log/conflicts.
- **Interactions**: assessment/attendance writes; CBC service
  dedup.

## 14. Audit
- **Purpose**: immutable, partitioned audit trail of every mutation.
- **Routes**: `/audit/logs`, `/platform/audit`.
- **Tables**: audit_events (partitioned), audit_log.
- **Interactions**: written by every service via `audit.Service`;
  append-only enforced (migration 0012).

## Cross-feature interaction map

```mermaid
graph LR
  Onboarding[Platform setup + wizard] --> Calendar & Structure
  Onboarding --> FinanceSeeds[Fee categories, channels, chart of accounts]
  Finance --> MPesa[M-Pesa pipeline]
  MPesa --> HoldingTank[Holding tank]
  MPesa --> Ledger[Forensic ledger + journals]
  HoldingTank --> Finance
  Finance --> Comms[Arrears reminders, receipts]
  Assessment --> Reports[Report cards]
  Reports --> SealedDocs[Sealed documents]
  Finance --> SealedDocs
  Attendance --> Gate[Gate + kiosk]
  TeacherSync[Offline sync] --> Assessment
  TeacherSync --> Attendance
  Comms --> Outbox[Outbox worker] --> SMS
  All[All services] --> Audit[audit_events]
```
---

# 5. Architecture Diagram

```mermaid
graph TD
  Browser["Browser / PWA (React SPA)"]
  Caddy["Caddy reverse proxy (TLS)"]
  PgBouncer["PgBouncer (transaction pool :6432)"]
  API["Go / Gin API :8080
  backend/cmd/api/server.go"]
  PG["PostgreSQL 18 (RLS enforced)"]
  Redis["Redis (rate limits, idempotency, OTP, tenant status)"]
  Workers["Background workers: allocation (15s), STK pusher (10s), outbox (2s), SMS (15s)"]
  Daraja["Safaricom Daraja API"]
  SMS["SMS provider"]
  SMTP["Email SMTP"]

  Browser -->|HTTPS| Caddy
  Caddy -->|/api/* /webhooks/* /health*| API
  Caddy -->|/assets/* + SPA| WEB["web (Nginx static)"]
  API --> PgBouncer
  PgBouncer --> PG
  API --> Redis
  Workers --> PgBouncer
  Workers --> Daraja
  Workers --> SMS
  Daraja -->|STK/C2B callbacks| API
  API --> SMTP
```

# 6. Data Flow Diagram

```mermaid
sequenceDiagram
  participant U as Client (SPA / PWA / Safaricom)
  participant M as Middleware chain
  participant H as Handler (domain package)
  participant DB as PostgreSQL (RLS)
  participant R as Redis
  participant W as Background workers
  U->>M: HTTP request (cookies + CSRF or bearer)
  M->>M: RequestID → logs → metrics → security headers → CORS → body limit
  M->>R: rate limit check (auth/tenant/sealed limiters)
  M->>M: TenantContextMiddleware: verify JWT → claims (tenant, roles)
  M->>DB: TenantTxMiddleware: BEGIN + set_config('app.current_tenant_id')
  M->>M: IdempotencyMiddleware (X-Idempotency-Key replay guard)
  M->>H: handler runs inside the request transaction
  H->>DB: queries (RLS-enforced; explicit WHERE tenant_id = $n)
  H-->>M: JSON response
  M->>DB: COMMIT (status < 400) or ROLLBACK
  M->>R: cache idempotent response (24h TTL)
  M-->>U: response + X-Request-ID + ETag
  Note over W,DB: async: outbox events claimed (FOR UPDATE SKIP LOCKED),
  dispatched outside tx, then resolved in a second tx with tenant context
  W->>DB: workers set app.worker='on' or tenant context per row
  W-->>U: SMS / receipts / M-Pesa STK prompts and ledger entries
```

# 7. ER Diagram

```mermaid
erDiagram
  users ||--o{ tenant_memberships : "has"
  schools ||--o{ tenant_memberships : "employs"
  guardians ||--o{ learner_guardians : ""
  learners ||--o{ learner_guardians : ""
  learners ||--o{ enrolments : "enrols"
  class_groups ||--o{ enrolments : "has"
  learners ||--o{ invoices : "billed"
  invoices ||--o{ invoice_lines : "lines"
  payments ||--o{ payment_allocations : ""
  invoices ||--o{ payment_allocations : ""
  mpesa_inbox ||--o{ payment_ledger : "allocated by worker"
  mpesa_holding_tank ||--o| payments : "resolved to"
  journal_entries ||--o{ journal_lines : ""
  ledger_accounts ||--o{ journal_lines : "posted to"
  attendance_registers ||--o{ attendance_marks : ""
  learners ||--o{ attendance_marks : ""
  assessment_events ||--o{ assessment_results : ""
  learners ||--o{ assessment_results : ""
  curriculum_versions ||--o{ learning_areas : ""
  report_runs ||--o{ report_cards : "generates"
  learners ||--o{ issued_documents : "sealed for"
  learners ||--o{ rfid_tags : "wears"
  outbox ||--o{ outbound_messages : "fan-out"
```

Full table-group detail and the migration history (0000–0065) are in
`assets/parts/04-data-model.md`.
# 8. Things You Must Know Before Changing Code

# Part 09 — Things You Must Know Before Changing Code

## Environment / build

1. **`backend/go.mod` requires Go 1.26**; the offline workspace has
   Go 1.23.5 and cannot download the pinned toolchain
   (`go build ./...` fails at `proxy.golang.org`). Do not "fix" the
   go.mod version just to build locally — the pin is intentional.
   Similarly `frontend/node_modules` is absent and `npm ci` is blocked.
2. **`git push` to origin is unreachable** (github.com DNS fails in this
   workspace). Commits accumulate locally; pushes must be retried later.
3. `backend/internal/handlers/` and `backend/internal/database/` are a
   legacy `net/http` layer (pre-Gin) not registered in
   `backend/cmd/api/server.go`. Do not add new routes there.
4. `backend/apply_*.sh` are historical patch scripts; do not run them on
   a current tree.

## Latent compile issue (verify before any build)

5. `backend/cmd/api/server.go` references `sealed.NewService` /
   `sealed.NewHandler` (route `GET /v/:token`, ~line 360) but the
   import block has **no import of
   `.../backend/internal/sealed`** (verified: 0 matches in the
   `import (...)` block). The file will not compile as written even
   with Go 1.26. Adding the import string to the import block is the
   one-line fix; confirm no other files in `package main` shadow it.
   (Recorded as finding in FEAT-002.)

## Sealed-document handler bug

6. `backend/internal/sealed/public.go` `Handler.VerifyDocument` checks
   `err != nil` first and returns 500 `VERIFICATION_ERROR`, but
   `Service.VerifyDocument` returns a non-nil error for revoked
   documents (`RevokedDocumentError`). Therefore **revoked documents
   return 500, and the 410 `DOCUMENT_REVOKED` branch is unreachable**.
   The 410 contract (also asserted in
   `docs/sealed-public-verification-contract.md` and the frontend
   `fetchPublicSealedDocument` 410 handling) is broken at the handler
   level. Fix: check `errors.As(err, &RevokedDocumentError{})` before
   the generic 500 branch.

## RLS and transactions

7. **Never use `SET LOCAL app.current_tenant_id = $1`** — PostgreSQL
   does not accept bind parameters in `SET`. Always
   `SELECT set_config('app.current_tenant_id', $1, true)` (see
   `backend/internal/db/database.go`).
8. Every request-scoped transaction is owned by
   `TenantTxMiddleware`; handlers get it via
   `middleware.TxFromGin(c)` / `TxFromContext`. Services' `q(ctx)`
   helpers fall back to the pool when no transaction is in context —
   that fallback runs **without tenant context, so RLS hides every
   row** (this exact bug zeroed the value-ledger dashboard once).
9. `schools` is FORCE-RLS; the tenant-status read must set
   `app.current_user_role = 'SAAS_ADMIN'` in its own transaction or it
   sees nothing (pattern in `tenantLicenseStatus`).
10. Backups and admin maintenance need a `BYPASSRLS` connection
    (`ADMIN_DATABASE_URL`); the app role cannot `pg_dump` the
    database.
11. `TenantTxMiddleware` commits only when status < 400 and no gin
    errors — a handler that writes 200 then `c.Error(...)` will
    still roll back. Conversely, streaming a response then failing
    gives the client a success-shaped reply with no committed data
    (idempotency middleware caches the 200 for 24 h — be careful with
    late failures).

## Workers

12. **No HTTP inside a transaction** — the STK pusher, SMS dispatcher
    and outbox worker all claim rows in one transaction, commit, then
    make network calls, and update state in a *second* transaction
    with `set_config('app.current_tenant_id', ...)`. Preserve this
    pattern in new workers.
13. Workers bypass RLS via `SET LOCAL app.worker = 'on'`
    (policy in `migrations/0003_mpesa_inbox.sql`), not via tenant
    context.
14. The outbox worker reads the `outbox` table only (an earlier
    version read a nonexistent `correlation_outbox` and silently
    never dispatched — the constant `tableName` documents this).
15. Allocation failure marks the inbox row `FAILED` with
    `retry_count + 1` but nothing re-queues failed rows
    automatically; the runbook requires manual reset to `PENDING`.

## Idempotency / ETag / 404 quirk

16. `CaptureBodyMiddleware` + Gin's default NoRoute previously
    produced **200 with empty body for unknown routes** (body-capture
    writer bypassed Gin's 404 path). server.go now registers explicit
    `NoRoute`/`NoMethod` JSON handlers — keep them.
17. Idempotency replay caches responses ≤ 64 KB for 24 h keyed by
    tenant+key+method+path. Handlers with side effects that continue
    after 200 (async workers) are *not* protected by this — only the
    HTTP response is.

## M-Pesa

18. Daraja callbacks are **unsigned**; the only auth is the shared
    `X-MPESA-Signature-Token` header (compared against
    `MPESA_WEBHOOK_SECRET` env) or IP allowlist. The server refuses
    to boot in production without one of them.
19. `mpesa_inbox` idempotency is `(tenant_id, trans_id)`; STK
    callbacks resolve tenants via `checkout_request_id`, C2B via
    `school_payment_channels.shortcode_or_account`. There is never
    an "unknown" tenant.
20. The "unmatched payments" flow
    (`backend/internal/finance/mpesa_unmatched.go`,
    `EnableMpesaUnmatched()`) is opt-in and intentionally incomplete
    (no sibling split, no amount ceilings, partial audit). Do not
    enable in production.
21. `payment_ledger` is append-only by trigger (migration 0032);
    never try to UPDATE/DELETE, use compensating negative entries.
22. Holding-tank `Resolve` posts the payment and allocates in the
    same transaction; the runbook's resolve endpoint is
    idempotency-guarded (409 on double resolve).

## Frontend

23. Role groups in `frontend/src/lib/roles.ts` must mirror
    `backend/internal/middleware/roles.go` exactly; a mismatch renders
    a page that then fails every request (comment in the file says
    the same).
24. Access/refresh tokens live only in HttpOnly cookies; never store
    tokens in localStorage. The cached session snapshot
    (`skulapp_session_v1`) is identity-only by design.
25. Stale access cookie on `/auth/login`, `/auth/refresh`,
    `/auth/invite/accept` is treated as "no session" server-side; the
    frontend must keep using `withCredentials` and the single-flight
    refresh, not manual token juggling.

## Migrations

26. Never edit an applied migration file (checksummed); add a new one.
    `repairedChecksums` in `backend/cmd/migrate/main.go` whitelists
    historical corrections — extend it only with the same
    adopt-don't-replay reasoning documented there.
27. `migrations/archive/` describes contradictory schema generations
    and must never be applied. Note the numbering gap (0050–0054,
    0063) and duplicate `0031_` prefix (two different files:
    `0031_auth_lookup_function.sql` and `0031_mpesa_ledger_hardening.sql`
    — lexical order decides which runs first).
28. A tenant with no ledger chart rows refuses in-kind intakes
    (onboarding seeds `ledger_accounts`; see
    `backend/internal/platform/onboarding.go` comment at ~line 127).
29. `cbc` package writes (`RecordAssessmentBatch`) validate
    performance levels 1–8; the 4-band (BE/AE/MC/EE) vs 8-point
    (BE2..EE1) distinction is per migration 0048 and the grading
    settings.

## Secrets hygiene

30. No credentials from `DEMO_LOGINS.txt`, `.env*`, or literal
    password/token values may appear in docs, commits, or logs.
    `devuser`/`bootstrapadmin` print generated passwords once.
---

# 9. Glossary

# Part 10 — Glossary

## Kenyan school domain terms

| Term | Meaning |
|---|---|
| **CBC** | Competency-Based Curriculum — Kenya's curriculum (2017+) replacing 8-4-4; assessment is criterion-referenced against competency levels, not ranked marks. |
| **KICD** | Kenya Institute of Curriculum Development — publishes the CBC (learning areas, strands, sub-strands); the platform's curriculum catalogue is seeded from KICD structure. |
| **KNEC** | Kenya National Examinations Council — national assessment body; the system tracks KNEC tool rules, submissions, export batches, and national result imports. |
| **Learning area** | CBC term for a subject (e.g. Mathematics, English). |
| **Strand / Sub-strand** | CBC hierarchy: learning area → strand → sub-strand (the assessable unit). |
| **Performance level** | CBC rating: 4 bands (BE Below Expectation, AE Approaching, ME/EE Meeting/Exceeding) or the 8-point scale (BE2..EE1, migration 0048). |
| **Grade** | CBC year group (Grade 1–6 for primary; PP1/PP2 pre-primary). |
| **Stream** | A class division within a grade (e.g. Grade 4 Blue); the timetable and registers are stream-scoped. |
| **Class group** | Grade + stream + year combination; the enrolment unit. |
| **Term** | School year division (Kenyan schools run 3 terms); fees and exams are term-scoped. |
| **Capitation** | Government per-pupil grants to public schools; tracked as `capitation_receipts` and allocated to invoices. |
| **Votehead** | Budget line / account category for school expenditures (linked in `journal_lines.votehead_id`). |
| **In-kind** | Non-cash contributions (food, firewood, supplies) valued and recorded as `inkind_intakes` against rates. |
| **Day scholar / Boarder** | Learner who commutes vs. boards; boarding is a fee category, and transport zones price day-scholar routes. |
| **Admission number** | Unique learner identifier (e.g. ADM8821); the key used to match M-Pesa bill references to learners. |
| **Bursar** | School finance officer role (`BURSAR`). |
| **BOM** | Board of Management (school governance); the (dev-only) BOM Oversight page aggregates school KPIs for the board. |
| **UPI / NEMIS** | National education management identifiers; the operations centre reports UPI/NEMIS gap counts. |
| **Shule Yetu / SkulApp** | Product names ("Our School" in Kiswahili / the system brand). |

## M-Pesa / payments terms

| Term | Meaning |
|---|---|
| **M-Pesa** | Safaricom mobile money; the dominant school fee payment channel in Kenya. |
| **Daraja** | Safaricom's developer API platform for M-Pesa (OAuth, STK, C2B). |
| **STK Push** | Sim Toolkit push: triggers a payment prompt on the payer's handset (`mpesa_stk_requests`, `InitiateSTKPush`). |
| **C2B** | Customer-to-Business: parents pay via paybill/till number; confirmation callbacks hit `/webhooks/mpesa/c2b`. |
| **Paybill / Till / Shortcode** | The business number identifying the school's M-Pesa account (`school_payment_channels.shortcode_or_account`, unique per active school). |
| **Bill reference (BillRefNumber)** | The account field the payer types — expected to be the learner's admission number. |
| **Holding tank** | Unmatched M-Pesa payments awaiting manual reconciliation (`mpesa_holding_tank`). |
| **Suspense account (2100)** | Ledger account where unmatched receipts park until resolved. |
| **Forensic ledger** | `payment_ledger` + hash-chained `ledger_events` (HMAC-SHA256) — immutable audit of every allocation. |

## System terms

| Term | Meaning |
|---|---|
| **Tenant** | One school's isolated data slice; `tenant_id varchar(50)`. |
| **RLS** | PostgreSQL Row Level Security — per-tenant isolation; `FORCE`d so even the owner is subject. |
| **`app.current_tenant_id`** | Transaction-local GUC set via `set_config(..., true)` that activates RLS. |
| **`app.worker`** | GUC (`'on'`) letting background workers pass worker-tolerant RLS policies. |
| **`app.current_user_role`** | GUC enabling `platform_admin_bypass` policies for SAAS_ADMIN/SUPER_ADMIN. |
| **Outbox** | Transactional outbox pattern: DB rows claimed then dispatched outside the transaction with retries and leases. |
| **Idempotency key** | `X-Idempotency-Key` header; Redis-cached response replay for 24 h. |
| **Delegated token** | `delegated_entry_tokens` — PIN-scoped class tokens for gate kiosk terminals. |
| **Sealed document** | Signatory-sealed, hash-stamped issued document with a public QR verification route (`/v/:token`) returning zero PII. |
| **DPIA** | Data Protection Impact Assessment (compliance module). |
| **DSR** | Data Subject Request (access/erasure etc.) under Kenya's Data Protection Act. |
| **R2 key** | S3-compatible object storage key for sealed PDFs and signature images. |
| **PITR** | Point-in-time recovery via WAL archiving. |
| **SLO** | Service level objective (docs/SLO.md). |
---

# 10. Appendix

## A. File index (top 50 prioritized)

| # | Path | Why it matters |
|---|---|---|
| 1 | `backend/cmd/api/server.go` | All wiring, routes, middleware order, workers (1056 lines) |
| 2 | `backend/cmd/api/outbox_dispatcher.go` | Outbox worker entry |
| 3 | `backend/cmd/migrate/main.go` | Checksummed migration runner + repairedChecksums |
| 4 | `backend/internal/middleware/tenant.go` | JWT/CSRF/tenant context |
| 5 | `backend/internal/middleware/tenant_tx.go` | Per-request tx + RLS + suspension gate |
| 6 | `backend/internal/middleware/roles.go` | Role vocabulary and groups |
| 7 | `backend/internal/middleware/idempotency.go` | X-Idempotency-Key replay |
| 8 | `backend/internal/middleware/cache.go` | ETag/304 body capture |
| 9 | `backend/internal/middleware/redis.go` | Redis client + fail-closed limiters |
| 10 | `backend/internal/db/database.go` | Pool, retry, circuit breaker, WithTenant |
| 11 | `backend/internal/auth/jwt.go` | JWT manager and claims |
| 12 | `backend/internal/auth/refresh.go` | Refresh rotation |
| 13 | `backend/internal/auth/recovery.go` | Security questions recovery |
| 14 | `backend/internal/auth/otp.go` | OTP sign-in |
| 15 | `backend/internal/finance/service.go` | Finance domain core (2813 lines) |
| 16 | `backend/internal/finance/write.go` | Finance write side |
| 17 | `backend/internal/finance/invoice_fsm.go` | Invoice state machine |
| 18 | `backend/internal/finance/allocation_worker.go` | M-Pesa allocation |
| 19 | `backend/internal/finance/mpesa_handler.go` | Webhook handlers |
| 20 | `backend/internal/finance/mpesa_events.go` | C2B events + resolve |
| 21 | `backend/internal/finance/mpesa_unmatched.go` | Opt-in unmatched flow |
| 22 | `backend/internal/daraja/stk.go` | STK push + OAuth cache |
| 23 | `backend/internal/holdingtank/service.go` | Holding tank + delegated tokens |
| 24 | `backend/internal/outbox/worker.go` | Outbox claim/dispatch |
| 25 | `backend/internal/sealed/public.go` | Public verification (bug documented) |
| 26 | `backend/internal/platform/onboarding.go` | Tenant setup seeds |
| 27 | `backend/internal/wizard/service.go` | Wizard state |
| 28 | `backend/internal/cbc/service.go` | CBC batch writes with sync dedup |
| 29 | `backend/internal/valueledger/service.go` | Value metrics |
| 30 | `backend/internal/money` (package) | Exact decimal arithmetic |
| 31 | `migrations/0001_baseline.sql` | Canonical schema |
| 32 | `migrations/0003_mpesa_inbox.sql` | Durable webhook inbox |
| 33 | `migrations/0013_ledger_tables.sql` | Double-entry ledger |
| 34 | `migrations/0032_append_only_ledger_enforcement.sql` | Ledger immutability |
| 35 | `migrations/0064_sealed_public_verification.sql` | Verification function |
| 36 | `migrations/0065_sealed_documents.sql` | Sealed documents schema |
| 37 | `migrations/README.md` | Migration model and RLS docs |
| 38 | `frontend/src/App.tsx` | Router, portals, guards |
| 39 | `frontend/src/lib/api.ts` | Axios + single-flight refresh |
| 40 | `frontend/src/lib/authStore.ts` | Zustand session store |
| 41 | `frontend/src/lib/roles.ts` | Frontend role groups (mirror) |
| 42 | `frontend/src/lib/sync.ts` | Offline queue drain |
| 43 | `frontend/src/pages/KioskPage.tsx` | Gate terminal |
| 44 | `frontend/src/pages/FinanceSTKPage.tsx` | STK operations |
| 45 | `frontend/src/features/sealed/PublicSealedDocument.tsx` | Public verifier UI |
| 46 | `infrastructure/docker/docker-compose.prod.yml` | Prod stack |
| 47 | `infrastructure/docker/Caddyfile` | Edge config |
| 48 | `scripts/deploy.sh` | Health-gated deploy |
| 49 | `docs/RUNBOOK.md` | Operations runbook |
| 50 | `MPESA_FORENSIC_LEDGER_SPEC.md` | Payments/ledger spec |

## B. Assumptions table (with confidence)

| Assumption | Confidence | Basis |
|---|---|---|
| server.go's missing sealed import is a genuine compile error, not a generated alias | High | 0 matches for sealed in the import block (verified with awk) |
| The sealed 410 branch is unreachable | High | Control-flow reading of public.go; frontend expects 410 |
| Auth access TTL is 15 min, refresh 30 days | High | server.go JWTManager constructor |
| Role groups exactly mirror frontend/backend | High | Both files read; comment confirms intent |
| Plans priced BASIC 0 / STANDARD 9900 / ENTERPRISE 24900 KES | Medium | MPESA spec + seed migration 0029, not independently re-derived |
| ~10k DAU scale target, RPO/RTO targets | Medium | DBA_DESIGN.md (design intent, not measured) |
| Unmatched-payments flow is disabled by default | Medium | `EnableMpesaUnmatched()` opt-in call; runbook statement |
| Redis rate limiting is fail-closed | High | middleware/redis.go + RUNBOOK "login fails closed" |
| Migration numbering gap (0050–0054, 0063) intentional | Low | Directory listing only; no explanation found |

## C. Open questions

1. Was the `0031_` duplicate prefix intentional, and which of the two
   files is authoritative on live databases?
2. Is the missing `sealed` import in server.go a work-in-progress or
   a regression from a partial merge? (It must be fixed before the
   next build; the `GET /v/:token` route depends on it.)
3. Does any live database still hold rows only reachable via
   `backend/internal/handlers` (legacy net/http layer)? Is that
   package scheduled for deletion?
4. The runbook says outbox rows fail after 8 attempts, but the worker
   constant is `maxAttempts = 5` — which is authoritative?
5. What re-queues `mpesa_inbox` rows marked FAILED (retry_count
   increments but nothing resets them)?
6. Who consumes `/finance/ledger/verify` and `/finance/board-pack`
   operationally (audit workflow owner)?
7. Is the `notification` package (single file) still used anywhere?

---

*Assembled from `assets/parts/01`–`10` by the codebase knowledge
documentation task. Environment: offline; builds not executable; all
verification structural (sections present, referenced paths exist,
Mermaid fences balanced, no secrets).*
