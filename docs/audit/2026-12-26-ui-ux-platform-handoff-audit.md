# Handoff audit — UI/UX, platform admin, contracts and customisation

Date: 2026-12-26
Scope: `main` through the finance/kitchen/in-kind port, the platform owner console
(`/platform/*`), shared UI primitives, API contracts and handoff readiness.

## 1. Verdict

**Ready for a controlled handoff review, with limits.** The core UI system is
consistent: tokenised colours, skip link, focus-trapped dialogs, tiered
confirmation dialogs, toast roles, data-table loading/empty/error states, and a
checked SPA-to-API route contract. The platform owner console is functional for
onboarding, support access, tenant status, billing, plans, invoices, audit and
password assistance.

**Not ready for an unconditional production sign-off.** This workspace has no
PostgreSQL, Redis or browser session. Migrations, DB-backed Go tests, real
screenshots and the live render were not exercised here. Follow the staging
checks in section 8 before production use.

## 2. References used

Industry baselines applied to the review:

- **WCAG 2.2 AA**: visible focus, keyboard escape from dialogs, non-colour
  status text, labelled form controls, live error regions.
- **Nielsen's usability heuristics**: visibility of system status, match between
  system and real world, error prevention, recognition over recall, help users
  recover from errors.
- **GOV.UK / design-system service patterns**: confirm irreversible actions with
  consequence text, say what happens next, keep the user's input after error,
  one clear page purpose.
- **Multi-tenant SaaS admin practice**: no cross-school data without explicit
  support context; audited impersonation; explicit tenant lifecycle; plan and
  entitlement limits visible before billing; safe data export.

## 3. Fixed during this audit

| Commit | Change | Verification |
| --- | --- | --- |
| `bf94e92` | Added the missing `/finance/in-kind`, `/finance/kitchen`, `/finance/value-ledger` screenshot-manifest entries and included tenant detail. Retrofit retry on Platform Audit error. Integration ping copy now says it checks the platform database, not the provider. | `check-routes.mjs` passes: 99 routes, 99 described. `tsc --noEmit` passes. |
| `c6472bc` | Starting a support session now fetches the read-only school token, switches the SPA identity to the target tenant, and ending it uses the platform cookie to revoke the session and restore the operator identity. Without this the operator navigated to `/dashboard` with the platform identity and school APIs returned 403. Backend token response now returns target user, tenant and roles. | `SaaSAdminDesk.test.tsx` 17/17, `ImpersonationBanner.test.tsx` 5/5, Go build passes. |
| `80fdd87` | Platform billing now manages the plan catalogue (create, edit, prices, limits, feature keys, active flag) and lists platform invoices with a confirmed Mark paid action. Plan creation now stores the termly price (falling back to 3 × monthly) and edits can change termly price and features. Onboarding now reads object-shaped plan features. Backend plan list accepts `include_inactive=true` for management. | `tsc --noEmit`, Go build and Go vet pass. |
| `e180035` | Tenant detail gained Edit school, Export data (confirmed because the file contains personal data), and Support access preselects the tenant on the impersonation screen. | `tsc --noEmit` passes. |
| `a797066` | Suspending a school from the main platform desk now requires typing the school slug, matching the registry and tenant detail confirmations. | `SaaSAdminDesk.test.tsx` 17/17, `tsc --noEmit` passes. |
| `e5a7eb8` | Removed the three unused legacy modal components (`GlobalModalDialog`, `AuditConfirmationModal`, `SiblingSplitModal`); `Dialog` and `ConfirmDialog` are now the only modal primitives. | `tsc --noEmit` passes. |
| `35980d4` | School branding uploads are limited to images of 512 KB or less, on the page and in `PATCH /school`. | `go test ./internal/school` passes. |
| `0904589` | `POST /learners` and `POST /staff` now return `409 PLAN_LIMIT_REACHED` when the school is at its plan's active learner or staff limit. Zero means unlimited; inactive learner imports are not blocked. | `go test ./internal/entitlements` passes. |
| `ea18b0c` | The school role matrix is now enforced in the API through `RequireCapability` on learner, guardian, staff, finance, attendance, assessment, report, gate and school-settings writes. | `go test ./internal/middleware` passes. |
| `fc65767` | Fixed platform export creation (requires and validates `tenant_id` and a known export type), fixed weighting profile update SQL, and added `GET /platform/knec/tools`. | Go build and vet pass. |
| `7c0246e` | Added the **Data Exports** and **Reference Data** console screens (weighting profiles and KNEC tools) with navigation, routes and screenshot manifest entries. | `tsc`, route checker (101/101) and API contract pass. |
| `c70973b` | Added **Archive school**, **Restore school** and typed-confirmation **Purge permanently** to tenant detail, plus an Archived filter in the registry and an Open action. | `tsc`, route checker and API contract pass. |
| `b87da92` | Plan feature keys are enforced on grading, CBC assessment, M-Pesa and advanced fee routes with `403 PLAN_FEATURE_REQUIRED`. | `go test ./internal/middleware` passes. |
| `2788f5b` | School customisations now use a version check: a save from a stale screen returns `409 CUSTOMIZATIONS_CONFLICT` instead of overwriting newer settings. | Go build, vet and `tsc` pass. |

## 4. Platform admin workflow review

Strengths:

- `/platform/*` routes sit behind the `SAAS_ADMIN`/`SUPER_ADMIN` route guard and
  backend `RolePlatformAdministrators`.
- `SaaSLayout` has a skip link, mobile drawer, pinned desktop nav, language
  toggle, sign-out, quick jump (`Cmd/Ctrl+K`), pending password-help badge and
  active-route states. `/saas-admin` redirects to `/platform/operations`.
- Operations Centre uses `Promise.allSettled`; partial failures show a stale
  banner instead of fake zeroes. Loading, forbidden and error states exist.
- Tenant status changes use optimistic confirmation, handle 409 conflict by
  reloading and offering retry, and suspend actions require a typed safety word.
- Impersonation requires a reason (minimum length), has a time limit, shows an
  audit banner, revokes on end, and is refused for the internal platform tenant.
- Onboarding validates identity fields, loads plans from the API, shows the
  temporary admin password once with copy, and links into the setup wizard.
- Platform Audit has trail/live tabs, searchable rows, expandable details and a
  retry action after the fix above.

Fixed platform-admin gaps from the first pass:

1. **Exports console added.** `/platform/exports` lists queue rows, filters by
   school/type/status, and queues a new export from the template list.
2. **Reference data console added.** `/platform/reference-data` manages weighting
   profiles and KNEC tools.
3. **Archive, restore and purge added.** Tenant detail handles the complete
   lifecycle; the registry has an Archived filter.

Remaining platform-admin gaps:

1. **Integration health is mostly static.** Providers report `unconfigured`
   rows; "Test Ping" checks the database and configured payment-channel count
   only. Copy states this, but real provider probes, webhook replay and secret
   rotation remain backend work.
2. **Several screens are hardcoded English.** Most platform pages do not use
   translation keys, and some toasts are English-only. The two new screens follow
   the same English pattern. This is acceptable only if English is the agreed
   platform-operator language.
3. **Async tenant export jobs have no progress view.** The synchronous export on
   tenant detail and the export queue screen exist; `POST /tenants/:id/export`
   job polling is still API-only.
4. **Operations latest-usage card takes `usage[0]`.** It assumes the backend
   sort is newest-first and shows one school's row, not an estate total.

## 5. UI/UX system review

What holds up:

- `Dialog` traps focus, closes on Escape, restores focus, locks background scroll
  and uses `aria-modal` plus a per-instance title id.
- `ConfirmDialog` supports three tiers, consequence text, before/after diffs
  and typed safety words; tests cover tier 3 blocking and routine confirms.
- Toasts use `role="status"` for success/info and `role="alert"` for errors, with
  per-type timing and hover/focus pause.
- Colour contrast tests pin approved token pairs. Status badges carry text, not
  colour alone. Numeric tables use tabular numerals.
- Empty/error/forbidden states are shared through `ViewState`; data tables use
  embedded empty rows with valid markup.
- Route-level error boundary wraps the app, and API errors are sanitised on the
  server.

Debt and risks:

1. **Legacy modals removed.** `Dialog` + `ConfirmDialog` are now the only modal
   primitives. Keep new screens on this pair.
2. **Form validation is mixed.** Platform forms use native `required` plus local
   error strings; school forms use translated field errors. Keep one pattern per
   new screen and attach errors to the field with `aria-describedby`/`role=alert`.
3. **Confirmation coverage is uneven.** Money and tenant suspension actions use
   confirmations; some destructive-looking actions (e.g. cancel/subscription
   changes) still save directly unless status is Suspended/Cancelled. Review new
   actions against the ConfirmDialog tiers.
4. **No live browser or accessibility scan was run here.** Keyboard and screen
   reader behaviour beyond the unit tests (focus trap, banner, dialog) needs one
   browser pass on staging, including mobile width for the platform nav and
   tables.
5. **Platform pages use dense tables on small screens.** Horizontal scroll is
   present, but the tenant detail and billing screens should be checked at 360 px.

## 6. Backend, API and contract review

Checks run on the tree:

- SPA-to-server route checker: **241 distinct SPA calls match 353 registered
  routes** (exit 0).
- Screenshot manifest checker: **99 routes declared, 99 described** (exit 0).
- Go build/vet and frontend typecheck/build/budget pass (see section 9).

Contract observations:

- **Fixed:** plan creation/update price and features mismatch; onboarding
  feature parsing; platform invoice screen existed only as API; tenant detail
  edit/export existed only as API.
- Platform routes consistently use `RequireRole(RolePlatformAdministrators)`.
  Tenant-scoped platform routes rely on the request transaction and platform RLS
  bypass; direct handler reads still use `h.q(c)` so the transaction is used.
- Error responses use validation helpers; 409 conflict is used for stale tenant
  status and duplicate email/phone.
- Money DTOs on new billing endpoints use `money.Decimal` / numeric database
  columns. The plan write path now uses decimal arithmetic for the 3× fallback.
- Remaining API-only or untested areas: async tenant export job polling, real
  integration provider probes, and the DB-backed platform tests (skipped
  without `TEST_DATABASE_URL`).

## 7. Customisation allowances

What a school can customise today:

| Area | Where | Status |
| --- | --- | --- |
| School identity: name, codes (MoE, KNEC, NEMIS, KEMIS), county, sub-county, ward, address, KRA PIN, motto, junior-school flag, locale, M-PESA account format | `/school` (`SchoolProfilePage.tsx`, `PATCH /school`) | Wired. Logo, stamp and head signature are stored as data URLs, capped at 512 KB and image-only on the page and API. |
| School workflow preferences: default attendance session, late cutoff, admissions/receipt prefixes, reminder threshold, SMS sender, auto SMS absence, report scale, positions, fee balance on report, closing note | `/school` Customisations tab (`PUT /school/customizations`) | Wired to JSONB `school_settings.customizations` with a version check. A stale save returns 409 and asks the admin to reload. |
| Role capability matrix (Head, Deputy, Bursar, Clerk, Teacher) | `/school` Roles tab | Enforced in the UI and by API middleware on learner, guardian, staff, finance, attendance, assessment, report, gate and school-settings writes. `view_learner_fee_status` and `export_markbooks_csv` still gate display/export only because there is no matching school export route. School admins and platform admins are never limited. |
| Module on/off toggles (In-kind, Transport, Boarding, Timetable, Parent Portal, Comms) | `/modules` (`GET/PUT /admin/modules`) | Backend-enforced through `RequireModule` on the relevant route groups. |
| Fee categories and fee structures, class streams, curriculum pin, calendar, teaching allocations, receipt prefixes | school admin screens | Present; covered by earlier audits and separate tests. |
| Plan catalogue, prices, learner/staff limits, feature keys, active flag | `/platform/subscriptions` Plans dialog | Limits are enforced on new learners and staff. Feature keys `grading`, `cbc_assessment`, `mpesa_payments` and `advanced_fees` are enforced by API middleware. `board_pack`, `multi_campus`, `api_access`, `email_support`, `priority_support` and `dedicated_support` remain sales-only until matching routes exist. |
| Curriculum versions | `/platform/curriculum` | Create, inspect areas/strands, publish/unpublish with confirmation. Learning-area editing and mapping are still API/seed-level. |
| Tenant setup (profile, calendar, streams, fee baseline, staff/learner seeds, clone from another school) | `/platform/tenants/:id/setup` | Wired with readiness checks and handoff confirmation. |

Customisation items fixed in this pass:

1. **Role capabilities are enforced by the API** (key writes listed above).
2. **Branding uploads are capped** at 512 KB and image-only on page and API.
3. **Plan limits and four feature keys are enforced.** Other feature keys are
   documented as sales-only labels.
4. **Customisation saves use a version check** and return 409 on stale edits.

Remaining customisation notes:

1. Two capability switches (`view_learner_fee_status`, `export_markbooks_csv`)
   still control display/export only.
2. Sales-only feature keys need routes before they can be enforced.
3. Branding images remain base64 data URLs stored in PostgreSQL; a move to
   object storage would reduce database size.

## 8. Handoff action list

Required before production handoff:

- Run migrations `0087_finance_allocation_ledger` and
  `0088_staff_compensation_profiles` and DB-backed Go tests on staging (not run
  here; no local PostgreSQL).
- Complete one browser pass on staging: platform login, onboard a school, setup
  wizard, impersonation start/read-only/end, suspend/archive/restore/purge with
  safety words, plan and reference-data edits, export queue, audit log, password
  assistance.
- Check that existing schools on the BASIC plan still have the routes they need,
  or adjust their plan feature keys before release.
- Change the temporary production admin password.
- Close/dismiss the Dependabot React PR after CI is green.
- Confirm `SLACK_WEBHOOK_URL`/deployment secrets and run the host smoke checks
  from `docs/DEPLOY_FINANCE_2026-12.md`.

Recommended next slices:

- Async tenant export job progress and download in the console.
- Real integration provider probes and webhook replay.
- Routes or removal for sales-only feature keys (`board_pack`, `multi_campus`,
  `api_access`).
- Localise platform operator screens if a Kiswahili operator experience is in
  scope.

## 9. Verification commands and limits

Run in this workspace:

```text
go build ./...                         pass
go vet ./...                           pass
go test ./internal/entitlements ./internal/middleware ./internal/school  pass
npx tsc --noEmit                       pass
npm run build                          pass
npm run budget                         pass (entry JS 192.7 KB gzip / 195 KB)
npx vitest run                         pass (206/206 tests)
node scripts/check-api-contract.mjs    pass (251 calls / 354 routes)
node scripts/ui-screenshots/check-routes.mjs  pass (101 / 101)
SaaSAdminDesk.test.tsx                 17/17
ImpersonationBanner.test.tsx           5/5
```

Not available here: PostgreSQL/Redis, a browser renderer, migrations against a
real database, screenshots, and DB-backed Go tests.
