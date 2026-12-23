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
  `platform/onboarding.go` comment).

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
