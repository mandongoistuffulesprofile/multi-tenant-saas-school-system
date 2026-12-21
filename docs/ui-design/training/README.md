# Training screenshots

Full-page captures of every route in `frontend/src/App.tsx`, for building
training material. Generated 2026-12-21 from
`main` at `d82cd49` (92 declared routes: 74 captured, 16 not photographed by
design, 2 skipped at run time).

| | |
| --- | --- |
| Size | 1440 px viewport at `deviceScaleFactor: 2` — every PNG is 2880 px wide, full page height |
| Data | fresh migrated database + demo tenant (`demo-school`), one `SCHOOL_ADMIN`, `TEACHER`, `PARENT` and a `SAAS_ADMIN` |
| Personas | each image was taken while signed in as the persona named in its section |
| Result | all 74 captured routes passed: no API 5xx, no uncaught page error, no console error beyond the signed-out session probes |

Regenerate with the harness (never by hand):

```bash
cd frontend && npm run build && npx vite preview --port 4173 &
node scripts/ui-screenshots/capture.mjs --out docs/ui-design/training --expand
```

On a host whose Chrome cannot capture beyond the viewport (chrome-headless-shell
aborts with `Protocol error (Page.captureScreenshot): Target closed`), add
`--expand`: it grows the viewport to the document height and takes a normal
viewport shot, producing the same full-page image. If system fonts are missing
every page renders with invisible text — set `FONTCONFIG_FILE` as described in
`scripts/ui-screenshots/README.md`.

## Signed-out screens (5)

| Screenshot | Route | Status | Notes |
| --- | --- | --- | --- |
| ![](00-login.png) | `/login` | ok |  |
| ![](01-forgot-password.png) | `/forgot-password` | ok |  |
| ![](02-reset-password.png) | `/auth/reset` | ok |  |
| ![](03-parent-activate.png) | `/parent/activate` | ok |  |
| ![](04-parent-forgot-password.png) | `/parent/forgot` | ok |  |

## School administrator (43)

| Screenshot | Route | Status | Notes |
| --- | --- | --- | --- |
| ![](05-select-school.png) | `/select-school` | ok |  |
| ![](10-admin-dashboard.png) | `/dashboard` | ok |  |
| ![](11-admin-learners.png) | `/learners` | ok |  |
| ![](12-admin-grades-streams.png) | `/grades-streams` | ok |  |
| ![](13-admin-teaching-allocation.png) | `/teaching-allocation` | ok |  |
| ![](14-admin-staff.png) | `/staff` | ok |  |
| ![](15-admin-structure.png) | `/structure` | ok |  |
| ![](16-admin-import-learners.png) | `/imports/learners` | ok |  |
| ![](17-admin-finance-invoices.png) | `/finance/invoices` | ok |  |
| ![](18-admin-gate-admin.png) | `/gate/admin` | ok |  |
| ![](19-admin-modules.png) | `/modules` | ok |  |
| ![](20-admin-finance-payments.png) | `/finance/payments` | ok |  |
| ![](21-admin-fee-categories.png) | `/finance/fee-categories` | ok |  |
| ![](22-admin-fee-structures.png) | `/finance/fee-structures` | ok |  |
| ![](23-admin-mpesa-ledger.png) | `/finance/mpesa` | ok |  |
| ![](26-admin-reconciliation.png) | `/finance/reconciliation` | ok |  |
| ![](27-admin-finance-adjustments.png) | `/finance/adjustments` | ok |  |
| ![](28-admin-finance-credits.png) | `/finance/credits` | ok |  |
| ![](29-admin-finance-refunds.png) | `/finance/refunds` | ok |  |
| ![](30-admin-calendar.png) | `/calendar` | ok |  |
| ![](31-admin-curriculum.png) | `/curriculum` | ok |  |
| ![](32-admin-assessment.png) | `/assessment` | ok |  |
| ![](34-admin-reports.png) | `/reports` | ok |  |
| ![](35-admin-attendance.png) | `/attendance` | ok |  |
| ![](36-admin-report-card-print.png) | `/reports/cards/:card_id/print` | ok |  |
| ![](37-admin-holding-tank.png) | `/finance/holding-tank` | ok |  |
| ![](38-admin-finance-capitation.png) | `/finance/capitation` | ok |  |
| ![](39-admin-finance-receipt-sequences.png) | `/finance/receipt-sequences` | ok |  |
| ![](41-admin-comms.png) | `/comms` | ok |  |
| ![](42-admin-comms-compose.png) | `/comms/compose` | ok |  |
| ![](43-admin-compliance.png) | `/compliance` | ok |  |
| ![](44-admin-breach-register.png) | `/compliance/breach-register` | ok |  |
| ![](45-admin-consent-notices.png) | `/compliance/consent-notices` | ok |  |
| ![](46-admin-dsr-requests.png) | `/compliance/dsr-requests` | ok |  |
| ![](47-admin-knec.png) | `/knec` | ok |  |
| ![](48-admin-retention-policies.png) | `/compliance/retention-policies` | ok |  |
| ![](49-admin-dpia.png) | `/compliance/dpia` | ok |  |
| ![](50-admin-school.png) | `/school` | ok |  |
| ![](51-admin-integrations.png) | `/integrations` | ok |  |
| ![](52-admin-profile.png) | `/profile` | ok |  |
| ![](53-admin-finance-stk.png) | `/finance/stk` | ok |  |
| ![](54-admin-finance-statement.png) | `/finance/statement` | ok |  |
| ![](99-admin-billing.png) | `/billing` | ok |  |

## Teacher (8)

| Screenshot | Route | Status | Notes |
| --- | --- | --- | --- |
| ![](60-teacher-classes.png) | `/teacher/classes` | ok |  |
| ![](61-teacher-attendance.png) | `/teacher/attendance` | ok |  |
| ![](62-teacher-grading.png) | `/teacher/grading` | ok |  |
| ![](63-teacher-progress.png) | `/teacher/progress` | ok |  |
| ![](64-teacher-remarks.png) | `/teacher/remarks` | ok |  |
| ![](65-teacher-evidence.png) | `/teacher/evidence` | ok |  |
| ![](66-teacher-sync.png) | `/teacher/sync` | ok |  |
| ![](67-teacher-gate-kiosk.png) | `/gate` | ok |  |

## Parent / guardian (8)

| Screenshot | Route | Status | Notes |
| --- | --- | --- | --- |
| ![](70-parent-home.png) | `/parent` | ok |  |
| ![](71-parent-fees.png) | `/parent/fees` | ok |  |
| ![](72-parent-attendance.png) | `/parent/attendance` | ok |  |
| ![](73-parent-consents.png) | `/parent/consents` | ok |  |
| ![](74-parent-notices.png) | `/parent/notices` | ok |  |
| ![](75-parent-progress.png) | `/parent/progress` | ok |  |
| ![](76-parent-receipts.png) | `/parent/receipts` | ok |  |
| ![](77-parent-child.png) | `/parent/child` | ok |  |

## Platform (SaaS) administrator (10)

| Screenshot | Route | Status | Notes |
| --- | --- | --- | --- |
| ![](80-saas-operations.png) | `/platform/operations` | ok |  |
| ![](81-saas-tenant-registry.png) | `/platform/tenants` | ok |  |
| ![](82-saas-tenant-onboarding.png) | `/platform/onboard` | ok |  |
| ![](83-saas-admin-desk.png) | `/platform/desk` | ok |  |
| ![](84-saas-curriculum.png) | `/platform/curriculum` | ok |  |
| ![](85-saas-subscriptions.png) | `/platform/subscriptions` | ok |  |
| ![](86-saas-integration-health.png) | `/platform/integrations` | ok |  |
| ![](87-saas-impersonation.png) | `/platform/impersonate` | ok |  |
| ![](88-saas-platform-audit.png) | `/platform/audit` | ok |  |
| ![](89-saas-tenant-setup.png) | `/platform/tenants/demo-school/setup` | ok |  |

## Not photographed

| Route | Why |
| --- | --- |
| `/cbc-assessment` | dev-only route: this build serves the not-found page — start the frontend with `npm run dev` to capture it |
| `/bom-oversight` | dev-only route: this build serves the not-found page — start the frontend with `npm run dev` to capture it |

The remaining manifest skips are redirect aliases, the not-found screen, routes
that need live tokens (`/auth/otp`, `/invite/accept`, `/v/:token`), `/teacher/profile`
(same page as `/profile`), and `/kitchen/burn-down` (needs seeded stock; empty
state only).
