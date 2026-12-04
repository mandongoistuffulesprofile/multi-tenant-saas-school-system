# UX reference — what to adopt, adapt or reject

A short reference for anyone (or any agent) changing this codebase. Each item
carries the practice, the evidence behind it, and a verdict based on what the
code **currently does**, not on what would be nice.

**How to use this document.** Verdicts are `ADOPT`, `ADAPT`, `REJECT`, or
`GAP`. `ADOPT` means the code already follows the practice and should keep
doing so; `GAP` means the practice is missing and the item names what is
missing. Claims about code are line-referenced. Claims about behaviour at
runtime were *not* executed: this environment has no browser, so anything
described as "would" is static analysis. Re-check in a browser before relying
on it.

**What is not settled here.** Safaricom's own Daraja documentation, KICD's
required primary-level report layout, the W3C WAI-ARIA grid pattern, real
device/bundle costs, and whether Background Sync runs on the browsers in use at
the pilot school. Do not encode an answer to those in code until someone
checks.

---

## 1. Context that constrains the design

| Fact | Consequence for this codebase |
| --- | --- |
| Android ≈92–93% of mobile OS share (StatCounter, Aug 2026); 98.2% of internet users on a smartphone (Jan–Mar 2026); desktops 0.5% | The phone is the product. Screens must work at 360px with a mid-range CPU. |
| ~4 in 10 Android devices on version 13 or older | No dependency on bleeding-edge browser APIs without a fallback. |
| Smartphones 63.7% of mobile devices | SMS is the dependable parent channel; an app is a bonus. |
| Mobile money subscriptions 53.4M, 100.1% penetration | M-Pesa is the default payment path, not an integration extra. |

---

## 2. Practices, evidence and verdicts

### 2.1 Payment status is a state machine — **GAP**

Evidence: community Daraja sources (blog/package docs, not Safaricom) say an STK
callback is a hint to verify, that result code 1037 (timeout) is not failure, and
that a second push must wait for a final answer; Daraja does not retry callbacks,
so a status query is the fallback. **Verify against Safaricom's own docs before
changing behaviour.**

Code: the frontend has no payment-status component with Pending / Paid / Failed /
Needs checking. `PAST_DUE` is never set anywhere in the backend (checked
previously: only read). The platform invoices screen now generates invoices but
nothing settles them.

Verdict: do not model payments as a boolean. This is a Stage 2 decision plus a
backend change, because the honest states depend on what Daraja actually returns.

### 2.2 Honest save/sync status for marks and attendance — **ADOPTED (2026-12)**

Evidence: a queued sync does not guarantee delivery; temporary and permanent
failures need different handling; storage can be evicted, so persistence must be
requested; Background Sync is not universal.

Code:

- Per-cell grid state: `frontend/src/lib/gradingSync.ts`, read from the stored
  row (`state`), so it survives a reload. `synced` is only written when the row
  says so.
- A partial batch no longer marks everything as saved; failed entries stay queued
  (`GradingGridPage` instant sync).
- Background sync is feature-detected: `frontend/src/lib/sync.ts`
  (`registerBackgroundSync`), and the SW relays `TRIGGER_OUTBOX_DRAIN`.
- Persistent storage is requested in `frontend/src/utils/durableStorage.ts` —
  **but nothing imports it.** `GAP (S)`: call it once at startup.
- No offline fallback page: `frontend/public/` holds only `icons/`,
  `manifest.webmanifest` and `sw.js`. MDN lists a custom offline page as part of
  the installable minimum. `GAP (S)`.

### 2.3 Marks entry for speed and safety — **ADAPTED**

Evidence: only blog-level sources; the W3C grid pattern is unverified. Treat as
heuristics, not standards.

Code: levels are chosen by tap, never typed (`FOUR_LEVELS` / `EIGHT_LEVELS` in
`GradingGridPage.tsx`); a lock exists (`backend/internal/assessment/write.go`
refuses edits when locked) and `POST /assessment/results/:result_id/reopen`
exists. `GAP (M)`: a keyboard or arrow-key path through the grid is absent, and
buttons are `w-10 h-10` (40px) — above the 24px AA minimum, below the 44px AAA
recommendation.

### 2.4 CBC-accurate inputs — **ADOPT, with one decision open**

Evidence: KNEC reports four levels each split in two (EE1 8 → BE2 1) for KJSEA;
KICD asks head teachers to explain why learners are no longer ranked; vendor
numeric bands (e.g. 80–100 = EE) are unreliable.

Code: the scale is fixed in code and configurable where it must be — eight-point
vs four-band comes from `school_settings` key `grading_config`
(`backend/internal/grading/scale.go`), which is versioned. Reports do not rank by
default: `backend/internal/reports/pdf.go` states "No total, percentage, mean
grade or rank is reported" and aggregates are opt-in.

Open decision: the required primary-level report layout. Do not encode one.

### 2.5 Learner identity status — **PARTIAL**

Evidence: Ministry deadline 31 Aug 2026 for KEMIS registration/validation; KEMIS
data drives Term 3 capitation; some records fail to generate an identifier; birth
certificates were originally mandatory though many children lack one.

Code: `upi_nemis_number` is stored and surfaced (`LearnersPage`, `BOMOVersight`,
platform onboarding). `GAP (M)`: no per-learner identifier status
(Valid / Missing / Needs fixing) and no head-teacher exceptions list — a missing
UPI is visible only by opening each learner.

Naming: sources disagree on UPI vs "Unique Learner Identifier", and KEMIS appears
to have replaced NEMIS. **Do not put a new label in the UI** until the current
official term is confirmed; the field is `upi_nemis_number` either way.

### 2.6 Forms and errors (GOV.UK pattern) — **PARTIAL**

Evidence: GOV.UK Design System guidance — say what went wrong and how to fix it,
an error summary at the top plus a message per field, disable native validation,
never colour alone.

Code: on-page alerts exist widely (`role="alert"` in login, onboarding, setup,
profile and ops pages). Field-level errors were added to tenant onboarding
(per-field `errors[]` from the API, red panel, county must come from the list).
`GAP (S)`: no summary block that links to each invalid field, and forms still
rely on the browser's own validation in places.

### 2.7 Accessibility baseline (WCAG 2.2) — **PARTIAL**

Evidence: AA target size is 24×24 CSS px; 44px is AAA and a reasonable choice for
primary phone actions; Redundant Entry (A) affects guardian/sibling data;
Dragging Movements (AA) requires a non-drag path.

Code: grid and register targets are 40px. Forms ask for guardian details per
learner with no reuse of a previously entered guardian. `GAP (M)` for redundant
entry in the sibling/guardian flow; timetable drag-and-drop needs a tap
alternative if it ships.

### 2.8 Empty states and first run — **ADOPTED**

Evidence: NN/g — a good empty state communicates status, aids learnability, and
offers a direct path to the key task. The "five items maximum" rule is a weak
source; treat it as a heuristic.

Code: `ViewState` covers loading/empty/offline/error across the app; the
first-run checklist reads real endpoints (`GettingStartedChecklist` calls the API
per step) rather than localStorage ticks.

### 2.9 Children's data and consent — **GAP (schema level)**

Evidence: ODPC Education Sector guidance (Dec 2023) and children's data note
(Nov 2025); consent must be express, unequivocal, free and specific; a school in
a real case used a pupil's image in advertising without parental consent. **Get
legal review; the full notes were not read.**

Code: `consent_notices` and `consent_records` exist, exposed through the
compliance routes (`GET/POST /compliance/consent-records`, revoke endpoint). But
`consent_records` is keyed to `(user_id, notice_id)` — it records a *user's*
acceptance of a notice. It cannot express "guardian X consents to photos of
learner Y for purpose Z". `GAP (L)`: per-purpose guardian consent for learner
images and third-party sharing.

Audit trail: exports record `created_by`; audit events exist. A "who viewed this
learner's data" view does not.

### 2.10 Parent communication, SMS-first — **PARTIAL**

Evidence: local vendors ship bulk SMS, fee reminders and attendance alerts; that
is marketing, and only shows what competitors offer.

Code: `comms` routes include template CRUD (`GET/POST/PATCH/DELETE
/comms/templates`) and compose (`/comms/compose`). `GAP (S/M)`: verify the
template manager is actually reachable in the UI (only `/comms` and
`/comms/compose` are routed) and that delivery status per message is shown.

---

## 3. Hard-code only what is law, standard or integrity

Fixed by design (do not make these editable):

- CBC level order and the eight-point structure — `EIGHT_LEVELS` in
  `GradingGridPage.tsx`, `backend/internal/cbc`, `grading/scale.go`.
- Money invariants: ledger corrections are reversals with an audit trail.
- Tenancy, auth, permission checks, audit logging.
- Payment status logic once verified upstream.
- Children's data obligations.

Configurable, with Kenyan defaults pre-filled:

| Setting | Where it lives today | Verdict |
| --- | --- | --- |
| Grading scale (4-band / 8-point) | `school_settings.grading_config`, versioned | ADOPT — the model to copy |
| Attendance gate policy | `school_settings.gate_policy`, versioned | ADOPT |
| Fee heads | `fee_categories` CRUD (`/finance/fee-categories`) | ADOPT |
| Fee structures | `/finance/fee-structures` | ADOPT |
| Payment channel (paybill/till/bank) | `payment_channels` + `/integrations` | ADOPT |
| Terms, years, exam windows | `POST /calendar/terms` and `/years`, list-only | **GAP** — create-only; no update or delete |
| Message templates | `/comms/templates` (backend) | Verify UI |
| School branding | `schools.logo_ref`, `stamp_ref` | Partial |
| Role bundles, approval rights | Fixed role constants; staff allowlist `HEAD/DEPUTY/BURSAR/CLERK/TEACHER` | **Product decision** |
| Time-boxed delegation (relief teaching) | Nothing — no expiry model | **GAP (M)** |

Two settings tables exist: `school_settings` (key/value, with a `version` column)
and `tenant_settings` (key/value, from the kitchen migration). `GAP (M)`:
consolidate, or at least state which one is canonical — two stores means two
places to look when a setting "doesn't apply".

Recommendation 1 (one place per tier) is not met: there is no `/settings` route
or hub page. Settings live across `/calendar`, `/integrations`, `/curriculum`,
`/finance/fee-categories`, `/finance/fee-structures`, grading settings and
in-kind settings.

---

## 4. The configuration test to run before onboarding

Not executed here. Run in a browser against a real school:

1. Move a term end date. Expect every screen that shows it to follow. **Expect
   failure today**: terms have no update endpoint.
2. Rename a class or stream, then open attendance, grading and reports.
3. Add a fee head and a fee structure line.
4. Change the grading scale from four-band to eight-point and open the grid.
5. Log out on a shared phone and confirm no learner data is readable offline.

Each failure is a finding; each finding gets a size (S/M/L) before it becomes
work.

---

## 5. Deliberately out of scope

Product tours (interruptive, skipped, forgotten per the cited NN/g material in
favour of empty states and contextual hints), dashboards without a decision
attached, decorative charts, gamification, chat-style assistants, and full
offline mode until the sync design above is shown to be insufficient.
