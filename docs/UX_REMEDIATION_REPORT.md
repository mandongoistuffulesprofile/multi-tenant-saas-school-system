# UX Remediation Report — Shule Yetu

Branch audited: `ux-audit` (created at `origin/freebuff/local-run` = `f7d78b3`, the newest branch on the remote).
Date: 2026-12-04.

## 0. Environment limitation (read this first)

The brief asks for a live browser audit of the running system. **That was not possible in this
execution environment and no live pass was performed.** Evidence:

| Requirement | Status here |
| --- | --- |
| `go` (backend is Go 1.26) | not installed; no root (`sudo` blocked by `no_new_privs`) |
| PostgreSQL | not installed; no root to install or initdb |
| Redis (`REDIS_URL` is required, `backend/internal/config/config.go:63`) | not installed |
| Chromium / any browser | not installed |
| Docker / Compose | not installed |

Network and npm both work, which is why the frontend checks below could run for real. Nothing in
this report was observed in a browser or against a running API. Every FACT below is therefore
**code-evidence**, not a screenshot or a click-through. Anything that needed the running system is
under ASSUMPTIONS or DEFERRED, not FACTS.

Because of that, this report does **not** claim the five-second-first-time-teacher test, the 360px
mobile check, dropped-connection behaviour, or any role-safety test against the backend were
performed. They are listed in DEFERRED with exactly what to run.

## 1. FACTS (verified in code)

### 1.1 Roles that exist (frontend vocabulary, mirrored from backend)

`frontend/src/lib/roles.ts` defines exactly ten codes: `SCHOOL_ADMIN`, `HEAD`, `DEPUTY`, `BURSAR`,
`CLERK`, `TEACHER`, `PARENT`, `GUARDIAN`, `SAAS_ADMIN`, `SUPER_ADMIN`. Permission groups:
`SCHOOL_ADMIN_ROLES` (admin/head/deputy), `FINANCE_ROLES` (+ bursar), `ACADEMIC_ROLES` (+ clerk,
teacher), `ADMIN_ROLES` (admin/head/deputy/clerk), `SAAS_ROLES` (saas/super admin).

There is **no** `ADMIN` role, yet `frontend/src/components/organisms/Layout.tsx` lists `"ADMIN"` in
`ALL_ITEM_ROLES` for `/dashboard` and `/profile`. It matches nobody; harmless but dead, and it hides
the fact that the real group is `ADMIN_ROLES`.

### 1.2 Navigation defects found

1. **Six sidebar labels rendered as raw developer keys.** `Layout.tsx` `LABEL_KEYS` includes
   `admissions_import`, `breach_register`, `consent_notices`, `dsr_requests`,
   `retention_policies`, `dpia`, and `isKey()` therefore calls `t()` on them — but
   `frontend/src/i18n/translations.ts` had no entry for any of the six. i18next returns the key
   when a translation is missing (`frontend/src/i18n/index.ts` documents exactly this: "A missing
   key renders as the key itself"), so a School Administrator's menu showed the literal strings
   `admissions_import`, `breach_register`, `consent_notices`, `dsr_requests`,
   `retention_policies`, `dpia`.
2. **Four more keys missing, including the login button.** The repo's own
   `frontend/src/i18n/keyCoverage.test.ts` was failing with 10 missing keys:
   `common.refresh`, `common.recording` (`FinanceMoneyInPage.tsx:310,403`), `auth.sign_in`
   (`LoginPage.tsx:68`), and `mpesa_page.needs_review_hint` / `mpesa_page.unreconciled_count`
   (`FinanceMpesaPage.tsx:142,163`). So the sign-in button rendered as `auth.sign_in`.
3. **A nav item its own role cannot open.** `/calendar` is guarded by `ADMIN_ROLES` in
   `App.tsx`, but `ALL_ITEM_ROLES["/calendar"]` was `[...ADMIN_ROLES, "TEACHER"]`. A teacher saw
   "Calendar", clicked it, and `RequireRole` redirected them to `/dashboard`.
4. **A tab with no route.** `TeacherLayout.tsx` ships a `/teacher/profile` tab (visible to
   TEACHER, SCHOOL_ADMIN, HEAD, DEPUTY) but `App.tsx` registers no such route, so the tab fell
   through to `NotFoundPage`.
5. **A control that opens an empty screen.** `TeacherLayout.tsx` rendered a hamburger whose only
   effect was a full-screen `bg-black/40` overlay containing no menu; clicking it closed itself.
   On a phone that looks like a broken screen, not a menu.
6. **`canSeeItem()` is a tautology.** `allowed(item.path) || allowed(item.path + "")` — both sides
   are identical. Dead branch in `Layout.tsx`.
7. **Nine finance pages are unreachable from navigation.** `App.tsx` registers 16 `/finance/*`
   routes; `SECTION_GROUPS` links 7. Not linked anywhere in the sidebar: `/finance/adjustments`,
   `/finance/refunds`, `/finance/credits`, `/finance/capitation`, `/finance/receipt-sequences`,
   `/finance/stk`, `/finance/statement`, `/finance/holding-tank`.
8. **Orphan icon map entry.** `ICON_MAP` has a `/platform` key that matches no route (routes are
   `/platform/*`).
9. **Duplicate URL for one page.** `/grades-streams` and `/structure` both render `StructurePage`
   (`App.tsx`). The second is an unlinked alias — keep, but it is a second address for the same
   screen.

### 1.3 Onboarding / platform admin (Phase 1)

- Onboarding is **not** a stub. `frontend/src/pages/saas/TenantOnboardingPage.tsx` is a two-section
  form (school identity, primary admin) plus three plan cards; `TenantSetupPage.tsx` (2037 lines)
  is a six-step wizard (`profile`, `calendar`, `structure`, `finance`, `seeds`, `review`) whose
  step state is server-derived from `STEP_CHECKS`, with explicit statuses
  `PENDING_SETUP` / `IN_PROGRESS` / `READY_FOR_HANDOFF` / `HANDED_OFF`.
- The plan field is **not** dead: `TenantOnboardingPage` posts `plan`, and
  `backend/internal/platform/write.go:228-240` falls back `plan_code` → `req.Plan` and rejects an
  unknown code with `plan_code does not match a known plan`. Seeded codes in
  `migrations/0029_seed_plans.sql` are `BASIC` / `STANDARD` / `ENTERPRISE`, which match the
  hardcoded frontend list and its prices (0 / 15000 / 45000 monthly).
- The success screen shows a one-time temp password and a "Continue setup" button into the wizard —
  a real, finite next step, not a dead end.
- `DashboardPage.tsx:438` renders `GettingStartedChecklist` with `storageKey` — but the component
  ignores `storageKey` (completion is server-derived). The prop is retained for call-site
  compatibility only; passing it is misleading.
- Checklist completion calls real endpoints that exist: `/school/integrations/channels`
  (`backend/cmd/api/server.go:517`), `/attendance/registers`, `/finance/fee-structures`,
  `/staff`, `/learners`.

### 1.4 High-stakes money screen (Phase 2 item 5)

`FinanceMoneyInPage.tsx` guards double-submit correctly: `recordPayment` sets `recording`, both
submit buttons are `disabled={recording}`, and the handler rejects a missing learner or
non-positive amount before calling the API (`:108-135`). This is the pattern the rest of the app
should follow.

## 2. ASSUMPTIONS (not verified)

1. That `RequireRole` redirect (rather than an inline "not allowed" message) is why the dead
   Calendar link looked like a dead end — inferred from `RequireRole.tsx`, not observed.
2. That the backend enforces the same role groups as `roles.ts`. The file's own comment says it
   mirrors `backend/internal/middleware/roles.go`; I did not read every route registration.
3. That every `/finance/*` page listed as unlinked is functional and only missing a nav entry.
   I did not open all nine.
4. That the seeded plan rows are present in every deployed database (`0029_seed_plans.sql` is a
   migration, so this depends on that migration having run).
5. Anything about visual layout, contrast, spacing, tap targets, first paint, or behaviour at
   360px — not observed; no browser.

## 3. FIXED (commits on `ux-audit`)

| Commit | What was wrong | What changed |
| --- | --- | --- |
| `4941f49` | Six sidebar labels and four other keys (including the login button) had no translation and rendered as their own key names | Added the six nav labels plus `common.recording`, `common.refresh`, `auth.sign_in`, `mpesa_page.needs_review_hint`, `mpesa_page.unreconciled_count` in **English and Kiswahili**. The repo's `keyCoverage` test, failing on exactly these ten keys, now passes. |
| `7cb6169` | Teacher Profile tab pointed at a nonexistent route; hamburger opened an empty black overlay | Added `/teacher/profile` → `ProfilePage`; removed the hamburger, its state and the empty overlay (the bottom TabBar is the shell's navigation). |
| `42aca45` | Teachers were shown a Calendar link their role cannot open | `ALL_ITEM_ROLES["/calendar"]` now matches the route guard (`ADMIN_ROLES`). |

Verified after the changes: `tsc --noEmit` exit 0; `vitest run` **91/91 passed** (previously 90/91,
the i18n failure); `vite build` exit 0.

Not pushed: this environment has no GitHub credentials. The commits sit on the local `ux-audit`
branch at `f7d78b3` + 3.

## 4. REMOVED / HIDDEN

- Removed the teacher shell hamburger button, its `menuOpen` state, and the empty full-screen
  overlay it controlled (`TeacherLayout.tsx`). Reason: the control did nothing except cover the
  page; navigation is the bottom TabBar.
- Hid the Calendar item from TEACHER in the sidebar. Reason: the route rejects the role, so the
  link was a guaranteed bounce.
- No page was deleted. The nine unlinked finance pages are **not** hidden by this work — see
  DEFERRED #1 for the decision that needs a product call.

## 5. DEFERRED (ranked by daily impact on a Kenyan school)

1. **Nine finance pages have no entry point** (`adjustments`, `refunds`, `credits`, `capitation`,
   `receipt-sequences`, `stk`, `statement`, `holding-tank`). A bursar cannot reach reversal,
   refund or statement screens at all. Approach: group them under Finance as a third tier
   ("Exceptions" / "Statements") or hide behind a "More" disclosure — a nav decision, not a code
   rewrite. **Highest impact: money flows.**
2. **No live verification of marks entry under a dropped connection.** `GradingGridPage` already
   caches events/roster and calls `recordOfflineAssessment`, and `AttendanceRegisterPage` is the
   only teacher page that touches `localStorage` — but "survives refresh mid-entry with a visible
   saved/unsaved indicator" was not tested. Approach: run the backend + a browser, enter marks,
   kill the network, refresh, confirm the draft returns.
3. **Backend field errors are flattened into one sentence.** `TenantOnboardingPage.tsx:208` shows
   `err.response.data.message`, but the API returns `{message, errors:[{field,code,message}]}`.
   A rejected plan shows "Invalid request" with no indication that the plan is the problem.
   Approach: render `errors[].field` next to the matching input — the pattern already used
   elsewhere in the app.
4. **Error banner styling is inconsistent with every other error surface.**
   `TenantOnboardingPage.tsx:208` uses `bg-slate-100 text-slate-900 border-red-200` — grey fill,
   red border. Approach: use the existing error styles used by `ViewState`/toasts.
5. **County is free text.** `TenantOnboardingPage` offers a county dropdown but the input accepts
   any string, and `county` is submitted unvalidated. Approach: require a value from
   `KENYA_COUNTIES` on blur.
6. **The onboarding page hardcodes the plan catalogue** instead of reading `/platform/plans`
   (which `SubscriptionsPage` and `OperationsCentrePage` already call). A plan price change in the
   DB will not appear here. Approach: fetch and render `/platform/plans`.
7. **`GettingStartedChecklist` accepts `storageKey` but ignores it.** Approach: delete the prop and
   the call-site argument, or document that completion is server-derived.
8. **`MyClassesPage` renders a camera emoji for any learner with `photo_ref`** and no photo, and
   shows a placeholder circle otherwise. Approach: render initials; drop the emoji.
9. **BURSAR can open `/learners` by URL but has no nav entry** (`ALL_ITEM_ROLES` lists
   `ADMIN_ROLES + TEACHER` while the route allows `ACADEMIC_ROLES`). Approach: decide whether a
   bursar needs the learner directory, then align both sides.
10. **Dead code**: `canSeeItem`'s tautological second clause, the `"ADMIN"` phantom role, the
    `/platform` icon-map entry. Approach: delete all three in one cleanup commit.
11. **`/structure` is a second URL for `StructurePage`.** Keep as an alias or drop it; not
    user-visible.
12. **Teacher workspace has no term-dates view.** Removing the Calendar link leaves teachers with
    no way to see term boundaries, which they need for report cards. Approach: a small read-only
    "Term dates" card on the teacher home, not admin CRUD access.

## 6. FINAL NAVIGATION MAP (as implemented now, after these commits)

Sidebar sections from `Layout.tsx` `SECTION_GROUPS`; visibility from `ALL_ITEM_ROLES`; route
guards from `App.tsx`.

**SCHOOL_ADMIN** — Dashboard; People: Learners, Grades & Streams, Teaching allocation, Staff,
Admissions; Finance: Money in, Invoices, Payments, M-Pesa ledger, Fee categories, Fee structures,
Reconciliation; Academics: Calendar, Curriculum, Assessment, Reports, Attendance; Outreach &
Compliance: Comms, Compliance, Data breaches, Consent notices, Data requests, Retention rules,
Privacy impact, KNEC; System: School, Integrations, Gate admin, Gate terminal; Profile.

**HEAD / DEPUTY** — same as SCHOOL_ADMIN (all groups include admin/head/deputy).

**CLERK** — Dashboard; People: Learners, Staff; Academics: Calendar, Curriculum, Assessment,
Reports, Attendance; Outreach: Comms; System: Gate terminal; Profile. (No finance, no compliance,
no school settings, no gate admin — matches its route guards.)

**BURSAR** — Dashboard; Finance: all seven linked finance pages; Academics: Curriculum,
Assessment, Reports, Attendance; System: Gate terminal; Profile. (`/learners` is reachable by URL
but not listed — DEFERRED #9.)

**TEACHER** — Dashboard; People: Learners; Academics: Curriculum, Assessment, Reports, Attendance;
Profile. Plus the teacher shell tabs: My classes, Grading, Attendance, Sync centre, Profile
(`/teacher/*`). Calendar is no longer offered.

**PARENT / GUARDIAN** — Parent portal only: Home, Attendance, Consents, Fees, Notices, Progress,
Receipts, My child. Plus a "Parent Portal" link in the staff sidebar if the account also holds a
staff role.

**SAAS_ADMIN / SUPER_ADMIN** — Platform console: Desk, Operations, Tenants, Onboard, Curriculum,
Subscriptions, Integrations, Impersonate, Audit. (`/saas-admin` redirects to `/platform/operations`.)

## 7. Regression checklist (what was actually re-tested)

Run and passed after the final edit:

- [x] `npx tsc --noEmit` — exit 0
- [x] `npm test` (`vitest run`) — 91/91 passed, including `src/i18n/keyCoverage.test.ts`
- [x] `npm run build` (`vite build`) — exit 0

Not run, and required before this is called done:

- [ ] Backend: `go build ./...`, `go vet ./...`, `go test ./...` (no Go toolchain here)
- [ ] Migrations on a fresh database; `cmd/rlscheck` tenant isolation
- [ ] Login → dashboard for each of the six school roles, confirming no raw keys and no dead links
- [ ] Teacher: Profile tab opens a page; no hamburger; Calendar absent
- [ ] 360px: sidebar drawer opens/closes, bottom TabBar reachable with a thumb
- [ ] Marks entry with the network dropped mid-entry; refresh; confirm no silent loss
- [ ] Record a payment twice quickly; confirm one payment

## 8. Addendum — second pass

Three further fixes, all frontend-only, committed after the report above.

| Commit | Problem | Fix |
| --- | --- | --- |
| `1e31694` | Nine finance pages were routed and implemented but linked from nowhere; a bursar could not refund, correct a payment or print a statement | Statements / Refunds / Adjustments are a sidebar group; `/finance/stk` joins Finance; credits, receipt sequences and holding tank are reachable from Command-K. BURSAR now sees the learner directory, which its route guard already allowed. |
| `ece8353` | The teacher home page loaded every learner in the school and called it "My classes" | Learner search (name or admission number) plus a class picker from `/structure/class-groups`, which teachers may read. Initials replace the camera emoji. |
| `6ab93ff` | Five ODPC registers sat in a head teacher's top-level menu | Linked from the Compliance hub; the sidebar keeps Compliance, Comms and KNEC. |

Checks after these: `tsc --noEmit` 0, `vitest` 91/91, `vite build` 0.

### What still needs a backend change (one small endpoint)

`MyClassesPage` cannot honestly filter to a teacher's own classes, and this is a data gap rather
than a UI gap:

- `GET /staff` is `RoleAdministrationStaff` (`server.go:591`), which excludes TEACHER.
- `GET /me/memberships` returns `tenant_id`, `school_name`, `subdomain`, `role` — no
  `membership_id` (`backend/internal/auth/handler.go:46-51`).
- `GET /structure/teaching-assignments` is teacher-readable and returns `staff_membership_id`,
  `class_group_id` and a class label when called unfiltered (`backend/internal/structure/service.go`),
  but nothing on the client maps the signed-in user to a `staff_membership_id`.

Smallest fix: add `membership_id` to the `/me/memberships` payload (one column on an existing
query). Then the page filters assignments by that id and the class picker opens on the teacher's
own classes. This was not written here because no Go toolchain exists in this environment and
shipping uncompiled backend SQL would be a guess.

### Revised deferred list

1. Per-teacher class filter — needs the `membership_id` addition above.
2. Marks entry under a dropped connection — unverified; `GradingGridPage` already caches and queues.
3. Backend field errors flattened into one sentence on the onboarding form
   (`TenantOnboardingPage.tsx:208`).
4. County accepted as free text on onboarding despite the county list.
5. Onboarding hardcodes the plan catalogue instead of reading `/platform/plans`.
6. `GettingStartedChecklist` accepts a `storageKey` it ignores.
7. Dead code: `canSeeItem`'s duplicate clause, the `"ADMIN"` phantom role, the `/platform` icon key.

## 9. Addendum — third pass (billing, dead code, onboarding errors)

### Billing was a facade; it is now a workflow

Verified before changing anything: `platform_invoices` has **no writer** in the backend (only a test
inserts rows), `PAST_DUE` is **never set** anywhere, and no job expires a subscription at `ends_at`.
So "invoices" and "arrears" could never contain real data. Separately, `GET /platform/subscriptions`
returns neither school name nor plan name, so the billing table showed two UUID columns per row.

| Commit | Change |
| --- | --- |
| `bc08ae1` | Billing is a per-school table: school, plan name, price, learners vs plan limit, billing status, end date with days-left. Adds a form for `POST /platform/subscriptions` — the only billing write endpoint, previously with no UI — to change plan, status and auto-renew. States plainly that invoices/payments are not tracked and labels the total "plan value", not revenue. Tenant registry gains Plan and Billing columns and a retry on failure instead of an empty list. |
| `78d0933` | The platform desk computed each school's fee from `tenant.plan_code`, which the registry does not return, so "projected revenue" was always KES 0; its fallback constants (9,900 / 24,900) matched no seeded plan. Fees now come from the tenant's subscription joined to `/platform/plans`, fallback corrected to 15,000 / 45,000. |
| `287f5af` | Fixture update only: the licence-conflict test counted every GET as a registry read. Assertions unchanged. |

### Other verified fixes

| Commit | Change |
| --- | --- |
| `a6d6dbb` | Deleted `src/offline/db.ts` + `syncEngine.ts` (572 lines) — two files that imported each other and were imported by nothing; the live queue is `lib/offline.ts` + `lib/sync.ts`. Removed a tautological role check, the undefined `ADMIN` role, a `/platform` icon key that is not a route, and the ignored `storageKey` prop. |
| `4df2ad6` | Onboarding now shows the API's per-field errors instead of a single "Invalid request", uses the app's standard error panel, and requires the county to come from the county list (it is stored unvalidated and feeds the learner register). |

### Claims corrected during this pass

- I earlier said `AttendanceRegisterPage` persisted drafts in `localStorage`. It uses IndexedDB via
  `cacheReference`. Corrected.
- I earlier proposed adding `SCHOOL_ADMIN` to the staff role dropdown. The backend allowlists exactly
  `HEAD, DEPUTY, BURSAR, CLERK, TEACHER` (`internal/staff` CreateHandler), so that one-line change
  would have produced a 400. It is a product decision plus a backend change, not a UI tweak.
- There is **no export UI** in the frontend at all, so the dead `/platform/exports` queue is
  unreachable rather than clickable. Nothing to hide.

### What cannot be verified here, and is therefore not claimed

No Go toolchain, Postgres, Redis or browser exists in this environment. Every commit above is
verified by `tsc --noEmit`, `vitest` 91/91 and `vite build`. None of it was seen running. The
remaining known defects are all backend and are listed with their file and line in section 8:
the export queue has no worker, the rate limiter fails closed on a Redis outage (`redis.go:94`),
`PAST_DUE` is never computed, and `platform_invoices` is never written.

### Deferred after this pass

1. Invoice generation and payment recording for platform billing (needs a backend writer; the table
   and columns already exist).
2. Rate limiter: fail open for authenticated traffic; per-user limit under a high tenant ceiling;
   stop hardcoding `X-RateLimit-Remaining: 0`.
3. Staff: another admin cannot be created (backend allowlist); deactivate uses native `confirm()`.
4. `MyClassesPage`: needs `membership_id` on `/me/memberships` to show a teacher's own classes.
5. Bulk report-card printing (per-card PDF exists; no class/term batch).
6. Arrears bucketed by amount, not by `oldest_due_date`, which is already fetched.
