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
screenshots and the live render were not exercised here. Several admin gaps
remain documented in section 8, and customisation is partly presentation-only
(see section 7).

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

Remaining platform-admin gaps:

1. **Exports have no console screen.** `GET /platform/exports`,
   `GET /platform/exports/templates`, `POST /platform/exports`, and the async
   tenant export job routes exist, but only the synchronous tenant download
   added on Tenant detail is reachable. Export history and job status need a
   screen if operators are expected to use the export queue.
2. **Reference data has no console screen.** Platform routes exist for weighting
   profiles and KNEC tools (`/platform/weighting-profiles`,
   `/platform/knec/tools`) but no page calls them. Curriculum versions do have a
   screen.
3. **Archived tenant purge is API-only.** `DELETE /platform/tenants/:id` refuses
   anything not `ARCHIVED`; no UI sets or shows `ARCHIVED`, so the purge flow
   cannot be completed from the console.
4. **Integration health is mostly static.** Providers report `unconfigured`
   rows; "Test Ping" checks the database and configured payment-channel count
   only. Copy now states this, but real provider probes, webhook replay and
   secret rotation remain backend work.
5. **Several screens are hardcoded English.** Most platform pages do not use
   translation keys, and some toasts in `SaaSAdminDesk` are English-only while
   the rest of that page is translated. This is acceptable only if English is
   the agreed platform-operator language.
6. **Plan limits are not enforced.** `max_learners` and `max_staff` are stored
   and displayed; no API path checks them when learners or staff are created.
7. **Operations latest-usage card takes `usage[0]`.** It assumes the backend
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

1. **Three modal implementations exist.** `Dialog` + `ConfirmDialog` are the
   supported pair. `GlobalModalDialog`, `AuditConfirmationModal` and
   `SiblingSplitModal` have no callers and do not share the focus trap. Remove
   or migrate them before another screen adopts them.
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
- Remaining API-only or untested areas: exports/export jobs, weighting profiles,
  KNEC tools, purge, and the DB-backed platform tests (skipped without
  `TEST_DATABASE_URL`).

## 7. Customisation allowances

What a school can customise today:

| Area | Where | Status |
| --- | --- | --- |
| School identity: name, codes (MoE, KNEC, NEMIS, KEMIS), county, sub-county, ward, address, KRA PIN, motto, junior-school flag, locale, M-PESA account format | `/school` (`SchoolProfilePage.tsx`, `PATCH /school`) | Wired. Logo, stamp and head signature are uploaded as data URLs and stored with the profile; no file-size/type limit is enforced in the page. |
| School workflow preferences: default attendance session, late cutoff, admissions/receipt prefixes, reminder threshold, SMS sender, auto SMS absence, report scale, positions, fee balance on report, closing note | `/school` Customisations tab (`PUT /school/customizations`) | Wired to JSONB `school_settings.customizations`. |
| Role capability matrix (Head, Deputy, Bursar, Clerk, Teacher) | `/school` Roles tab | Persisted, and used by frontend navigation/capability gating. **Not enforced by backend handlers or middleware.** A user can still call APIs allowed by their backend role even if the school switched the capability off. |
| Module on/off toggles (In-kind, Transport, Boarding, Timetable, Parent Portal, Comms) | `/modules` (`GET/PUT /admin/modules`) | Backend-enforced through `RequireModule` on the relevant route groups. |
| Fee categories and fee structures, class streams, curriculum pin, calendar, teaching allocations, receipt prefixes | school admin screens | Present; covered by earlier audits and separate tests. |
| Plan catalogue, prices, learner/staff limits, feature keys, active flag | `/platform/subscriptions` Plans dialog | Added here. Feature keys describe sales entitlements; limits are not enforced by the API. |
| Curriculum versions | `/platform/curriculum` | Create, inspect areas/strands, publish/unpublish with confirmation. Learning-area editing and mapping are still API/seed-level. |
| Tenant setup (profile, calendar, streams, fee baseline, staff/learner seeds, clone from another school) | `/platform/tenants/:id/setup` | Wired with readiness checks and handoff confirmation. |

Customisation risks to resolve before promising "customisable":

1. **Role capability matrix is UI-only.** Either enforce capabilities server-side
   or label the screen as navigation preferences, not security permissions.
2. **Branding uploads are base64 data URLs with no size cap.** Add a maximum
   image size and type check before saving, or move uploads to object storage.
3. **Plan feature keys are descriptive only.** No middleware checks them.
4. **School customisation document is a single JSONB row.** There is no schema
   version or optimistic concurrency control; last save wins.

## 8. Handoff action list

Required before production handoff:

- Run migrations `0087_finance_allocation_ledger` and
  `0088_staff_compensation_profiles` and DB-backed Go tests on staging (not run
  here; no local PostgreSQL).
- Complete one browser pass on staging: platform login, onboard a school, setup
  wizard, impersonation start/read-only/end, suspend with safety word, plan edit,
  invoice mark-paid, tenant export, audit log, password assistance.
- Change the temporary production admin password.
- Close/dismiss the Dependabot React PR after CI is green.
- Confirm `SLACK_WEBHOOK_URL`/deployment secrets and run the host smoke checks
  from `docs/DEPLOY_FINANCE_2026-12.md`.

Recommended next slices:

- Exports console and export job history.
- Weighting profiles and KNEC tools screens, or remove those routes from the
  intended operator surface.
- Archived-tenant view and purge flow with typed confirmation.
- Server-side enforcement (or clear labelling) for role capabilities and plan
  limits.
- Branding upload size validation and removal of the three unused modal
  components.
- Localise platform operator screens if a Kiswahili operator experience is in
  scope.

## 9. Verification commands and limits

Run in this workspace:

```text
go build ./...                         pass
go vet ./internal/platform ./cmd/api   pass
npx tsc --noEmit                       pass
npm run build                          pass
npm run budget                         pass (entry JS 192.4 KB gzip / 195 KB)
npx vitest run                         pass (206/206 tests)
node scripts/check-api-contract.mjs    pass (241 calls / 353 routes)
node scripts/ui-screenshots/check-routes.mjs  pass (99 / 99)
SaaSAdminDesk.test.tsx                 17/17
ImpersonationBanner.test.tsx           5/5
```

Not available here: PostgreSQL/Redis, a browser renderer, migrations against a
real database, screenshots, and DB-backed Go tests.
