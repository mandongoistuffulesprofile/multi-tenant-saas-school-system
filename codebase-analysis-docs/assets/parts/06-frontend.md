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

- `frontend/src/lib/offline.ts` + `offline/db.ts` + `offline/syncEngine.ts`:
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
