# UI/UX Redesign — Tracked Plan

Source documents:

- `school-admin-design-spec.md` (SAM-DESIGN-001) — **base**. Its palette already
  matches `frontend/src/styles/index.css`, so nothing there needs a rebrand.
- `School Admin SaaS — UI UX Design Specification` — **additions**. Its extra
  tokens, status rules, confirm tiers and page specs are adopted here.

## Decision: hybrid, not either/or

The base document keeps the navy/brass system the code already ships. The
longer document supplies the parts the base omits: the shades that actually
pass contrast, one status dictionary, confirm tiers with a diff, and the
per-page state matrix.

Nothing is discarded. The difference is order and risk: tokens and primitives
first, page rewrites last, one verified slice at a time.

## The rule for ticking a box

A box is ticked only when the change exists **and** a check passed in the same
session. Record the command in the Evidence column. If a check was not run, the
box stays unticked and the item says `pending check`.

`npx tsc --noEmit` — type check.
`npx vitest run` — unit tests.
`npm run build` — production build.

## Phase 1 — Tokens

| # | Task | State | Evidence |
|---|---|---|---|
| 1.1 | Add `--border-strong` #8792A5 (3.1:1 on white) and use it for `.input-field` | [x] | styles/index.css |
| 1.2 | Add `--warning-700` #8A5516 (6.2:1); base warning is 4.47:1 and fails as text | [x] | styles/index.css, tailwind.config.js |
| 1.3 | Add tints: `success-50` #EAF0EE, `warning-50` #FBF3E6, `danger-50` #F6EBEB | [x] | styles/index.css, tailwind.config.js |
| 1.4 | Expose `border-strong` as a Tailwind border colour | [x] | tailwind.config.js |
| 1.5 | Add radius and motion tokens (`--radius-*`, `--motion-*`, `--ease-out`) | [x] | styles/index.css |
| 1.6 | Add a `.tnum` utility for tabular numerals | [x] | styles/index.css |
| 1.7 | Contrast test over the approved pairs (fails the build if one drops) | [x] | lib/contrast.test.ts (6 tests), reads tokens from index.css |
| 1.8 | Mark `kenyan-*` aliases deprecated in a comment and count usages | [x] | zero usages found in `src`; aliases removed (also 6.1) |

## Phase 2 — Primitives

| # | Task | State | Evidence |
|---|---|---|---|
| 2.1 | `formatStatus(code, domain)` with fallback + one-time warn; no underscores render | [x] | lib/status.ts, lib/status.test.ts (5 tests) |
| 2.2 | Use `formatStatus` in Learners and Staff status badges | [x] | LearnersPage.tsx, StaffPage.tsx |
| 2.3 | Toast: success/info use `role="status"`, error/warning use `role="alert"` | [x] | ToastProvider.tsx (`isError` covers warning), 3 tests pass |
| 2.4 | Toast timing: per-type durations, pause on hover and focus | [x] | upstream `lib/toast.ts` + `ToastProvider.tsx`; my `??` precedence fix was replaced by that rewrite |
| 2.5 | Toast container announced as a labelled region, bottom-right per spec | [x] | labelled region, moved to `bottom-4 right-4` with newest nearest the corner |
| 2.6 | `Input`: `className` applies to the control only; helper linked by `aria-describedby` | [x] | atoms/Input.tsx |
| 2.7 | `Dialog`: per-instance title id via `useId` (no duplicate `dialog-title`) | [x] | already upstream in dialog/Dialog.tsx; covered by dialog/Dialog.test.tsx |
| 2.8 | `DataTable`: empty state inside `tbody > tr > td` (was invalid table markup) | [x] | upstream already nests it; DataTable.test.tsx guards it |
| 2.9 | `Badge` variants use the token tints, not raw `blue-100` / `amber-200` | [x] | atoms/Badge.tsx; success/warning/danger/brand tints, contrast test covers them |
| 2.10 | `ViewState` gains `forbidden` + `stale` flag; error keeps last good data | [x] | organisms/ViewState.tsx `stale` + `StaleBanner`; ViewState.test.tsx (4 tests) |
| 2.11 | `Skeleton` only after 200 ms, matching final layout shape | [x] | atoms/Skeleton.tsx `delayMs = 200`; Skeleton.test.tsx (3 tests) |
| 2.12 | `Button`: danger uses the danger token | [x] | atoms/Button.tsx `bg-danger`; error text elsewhere is `red-600` (#DC2626, 4.5:1) |

## Phase 3 — Shell

| # | Task | State | Evidence |
|---|---|---|---|
| 3.1 | Sidebar on `brand-800` with an accent marker on the active item | [x] | Layout rendered in jsdom: navy `<aside>` + exactly one `[aria-current="page"]` link that follows navigation; CSS marker rule checked beside it |
| 3.2 | Skip link to main content | [x] | Layout rendered: skip link is the first focusable element, target `#main-content` is a `MAIN` with `tabindex=-1`, and `.focus()` lands on it |
| 3.3 | `scroll-padding-top: 104px` so sticky chrome cannot hide focus | [x] | index.css rule (jsdom cannot compute it, so it stays a CSS read next to the rendered focus check in 3.2) |
| 3.4 | Top bar: 56px, 85% white with 8px blur, solid fallback | [x] | Layout rendered: sticky `header` above main with `bg-white/85` + `backdrop-blur-md` |
| 3.5 | Impersonation banner in brass with countdown and End session | [x] | Rendered inside the top bar with a real session in storage; ending it posts to the server (6 shell + 5 banner tests) |
| 3.6 | The same shell for every role: Teacher, Parent and Platform layouts | [x] | One `atoms/SkipLink` and one `organisms/TopBar` used by all four layouts (no copied markup); `#main-content` focus target, navy sidebar/drawer with `.nav-item` brass marker; rendered per-role checks in shell.test.tsx |
| 3.7 | Teacher and parent drawers are proper modal drawers | [x] | `lib/useFocusTrap.ts`: focus goes to the first control on open, Tab and Shift+Tab wrap (including when focus is outside), Escape closes, and focus returns to the menu button from Escape, the close control and a nav link. The page behind is `inert` + `aria-hidden` while open; drawer is `role="dialog"` + `aria-modal`; 14 rendered tests. `dialog/Dialog` now uses the same hook (its own trap removed), so one keyboard implementation serves dialogs and drawers |

## Phase 4 — Tables and patterns

| # | Task | State | Evidence |
|---|---|---|---|
| 4.1 | URL-synced search, sort and page for list pages | [x] | `lib/useUrlState.ts` + `DataTable syncUrl`; 5 hook tests; adopted on Compliance, Retention, Breach, DSR, DPIA, Consent |
| 4.2 | Confirm tiers 1–3 with a consequences dialog | [x] | ConfirmDialog `tier`; tier 3 keeps the typed word, tier 1 ignores it; 3 tests |
| 4.3 | Diff view (Before/After) for important actions | [x] | ConfirmDialog `diff`; tested; used on staff and learner deactivation |
| 4.4 | `DataTable` row selection + bulk bar | [x] | `selectable`/`selectedKeys`/`onSelectionChange`; 2 tests |
| 4.5 | Density toggle, remembered | [x] | `table_density` in localStorage; tested |
| 4.6 | Four distinct empty states: first-use, no-results, no-permission, error | [x] | `emptyKind` + `errorMessage`; 4 tests |

## Phase 5 — Pages, in this order

| # | Page | State | Evidence |
|---|---|---|---|
| 5.1 | Learners | [x] | loading, error, forbidden and stale gates added; empty state split first-use vs no-results; filter chips use tokens; `tsc` + build green |
| 5.2 | School dashboard | [x] | all-failed now shows error with retry, all-refused shows forbidden, partial failure uses `StaleBanner`; first-run checklist covers the empty case |
| 5.3 | Finance (overview, invoices, payments, fees) | [x] | overview is the dashboard (5.2); invoices, payments, fee structures and fee categories have loading, empty, error + retry, and categories also handle forbidden |
| 5.4 | Platform Operations Centre | [x] | loading, error with retry, forbidden for 401/403, and a stale banner when some panels fail; statuses formatted |
| 5.5 | Tenant onboarding | [x] | setup wizard has loading, missing-tenant and error states, now with retry; onboarding is a create form, so it has ready and inline-error states, not a list state |
| 5.6 | Impersonation | [x] | page gains loading, error with retry and forbidden gates; the loader no longer depends on toast identity, so it cannot loop |

Each page gate: loading, empty, error, forbidden and ready states built; no
underscored status; every KPI linked or reclassified; `tsc` and `build` green.

## Phase 6 — Clean-up

| # | Task | State | Evidence |
|---|---|---|---|
| 6.1 | Remove `kenyan-*` aliases once usages reach zero | [x] | removed from index.css and tailwind.config.js; search shows no usage |
| 6.2 | Sweep remaining enum strings | [x] | every status display site uses `formatStatus`; form selects keep raw codes by design; search for `{x.status}` shows no display left |
| 6.3 | Manual keyboard and 200% zoom pass | [ ] | cannot run in this VM |

## Known blockers (verified, not yet fixed)

| # | Blocker | Evidence |
|---|---|---|
| B1 | `SaaSAdminDesk.test.tsx` stale assertions | **Closed.** 11 failures came from real behaviour changes the tests had not followed: licence writes now pass through the confirm dialog, the desk reports refusals through the toast, form placeholders were renamed, and the success path uses `navigate()` not `window.location`. Tests now confirm the dialog and assert the toast. 17/17 pass |
| B2 | No browser in this VM, so no visual or keyboard proof of any UI change | `cloud_show_dev_server` preview only; unverified visually |

Repaired while merging (upstream had them broken): `gate.welcome_verified` added to
en + sw, `document.documentElement.lang` now follows the locale, the stale toast
test rewritten, the kiosk copy assertion updated, desk test given a toast stub.

## Decisions (answered 2026-12-09)

| # | Decision | Answer | State |
|---|---|---|---|
| D1 | Poppins for titles | **Retire** | Done: no `Poppins` in `src`, `tailwind.config.js` or `index.html`. Titles use Plus Jakarta Sans, body uses DM Sans |
| D2 | Icon library | **Keep `lucide-react`** | Done: already the only icon dependency; no second set added |
| D3 | Illustrations in empty states | **None** | Done: empty states use one icon plus one sentence (`ViewState`, `DataTable`) |
| D4 | Impersonation permissions | **Read-only by default** | Not implemented: no `.go` file in the repo (`backend/`, `server/`) mentions impersonation, so the permission cannot be enforced here. The UI and the audit banner exist; the rule needs the platform service that owns `/platform/impersonations` |
| D5 | Offline scope | **Form drafts only** (accepted) | Done by scope: the existing outbox keeps drafts; no write queue was built |

## Audit (2026-12-09)

Checked against the code, not the plan text:

| # | Finding | State |
|---|---|---|
| A1 | `DataTable` row selection (`selectable`) was built but unused | Fixed: the Payments table selects receipts and exports only the ticked ones; `DataTable` gained a `bulkActions` slot, and CSV writing moved to `lib/csv.ts` shared with the full-table export |
| A2 | No action used confirm tier 3 (typed word) | Fixed: deleting a message template in Comms asks the operator to type DELETE; the confirm stays disabled for a near miss |
| A3 | `emptyKind` was set on Learners only | Fixed: Payments distinguishes first-use ("waiting for its first payment") from no-results ("No records match") and gained a receipt search to make that state reachable |
| A4 | `useFocusTrap` could leave focus on the page when the first choice was disabled or detached | Fixed: falls back to the panel; hidden inputs and hidden subtrees are skipped |
| A5 | `Dialog` keyboard code duplicated the drawer trap | Fixed: one `useFocusTrap` for both |
| A6 | Skip link and top bar markup copied across layouts | Fixed: one `SkipLink` and one `TopBar` for all four layouts |

## Session log

| Date | Slice | Checks | Commit |
|---|---|---|---|
| 2026-12-09 | Primitives: status, toast, dialog, table, input; hybrid tokens | `tsc` 0, 109 tests / 21 files, build ok | see `git log` |
| 2026-12-09 | Phase 5.3 fee pages + 5.5 setup retry | `tsc` 0, 129/140 (B1), build ok | see `git log` |
| 2026-12-09 | Phase 5.6 impersonation page gates | `tsc` 0, 129/140 (B1), build ok | see `git log` |
| 2026-12-09 | Phase 5.3 invoices + 5.4 operations centre gates | `tsc` 0, build ok | see `git log` |
| 2026-12-09 | Phase 5.2 dashboard states | `tsc` 0, 129/140 (B1 only), build ok | see `git log` |
| 2026-12-09 | Phase 5.1 Learners page gates | `tsc` 0, 129/140 tests (B1 only), build ok | see `git log` |
| 2026-12-09 | Phase 6.2 status sweep; desk reload loop fixed | `tsc` 0, 124/140 tests pass (B1: 16 → 11) | see `git log` |
| 2026-12-09 | Phase 6.1 + status sweep part 1; aliases deleted | `tsc` 0, build ok | see `git log` |
| 2026-12-09 | Phase 4: URL filters, confirm tiers + diff, table selection, density, four empty states | `tsc` 0, 17 new tests pass, build ok | see `git log` |
| 2026-12-09 | Phase 3 shell: navy sidebar, skip link, scroll offset, glass top bar, brass support banner | `tsc` 0, shell + banner tests pass, build ok | see `git log` |
| 2026-12-09 | Phase 1.7 + 2.9–2.12: contrast test, badge tints, stale banner, skeleton delay | `tsc` 0, 13 new tests pass, build ok | see `git log` |
| 2026-12-09 | Adopted A1 rows selection + export on Payments, A2 tier 3 on Comms template delete, A3 empty states on Payments | `vitest` 184/184 in 30 files, `tsc` 0, build 0 | see `git log` |
| 2026-12-09 | Decisions D1–D5 recorded; audit A1–A6; trap fallback and hidden-input fixes | `vitest` 175/175 in 28 files, `tsc` 0, build 0 | see `git log` |
| 2026-12-09 | Phase 3.7: `Dialog` moved onto `useFocusTrap`; trap gained `initialFocusRef` | `vitest` 172/172 in 27 files, `tsc` 0, build 0 | see `git log` |
| 2026-12-09 | Phase 3.7: modal drawers, inert background, focus return from every close path | `vitest` 171/171 in 27 files, `tsc` 0, build 0 | see `git log` |
| 2026-12-09 | Phase 3.7: shared SkipLink + TopBar in all layouts; drawer focus trap | `vitest` 159/159 in 27 files, `tsc` 0, build 0 | see `git log` |
| 2026-12-09 | Phase 3.6: teacher, parent and platform shells brought to the same navy sidebar, skip link and frosted bar | `vitest` 153/153 in 27 files (12 new per-role checks), `tsc` 0, build 0 | see `git log` |
| 2026-12-09 | Shell tests render the real layout; B1 desk tests fixed; desk shows the `saas_desk.stale` word | `vitest` 141/141 in 27 files, `tsc` 0, build 0 | see `git log` |
| 2026-12-09 | Merged upstream `c433615` + `5e4be2f`; kept upstream primitives, re-applied status labels and tokens; fixed i18n regressions | `tsc` 0, build ok, suite: 107 tests, 16 desk timeouts remain (B1) | see `git log` |
