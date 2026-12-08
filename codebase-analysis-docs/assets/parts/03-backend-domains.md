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
| `cbc` | `NewService` | CBC batch assessment insert with sync_id dedup + optimistic locking; consumed by `handlers/handlers.go` (legacy HTTP layer) |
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
