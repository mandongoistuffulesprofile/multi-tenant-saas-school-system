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
