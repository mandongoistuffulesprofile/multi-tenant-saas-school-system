# Part 04 — Data Model

## Conventions

- **IDs**: UUID PKs via `gen_random_uuid()` (`pgcrypto`).
- **Tenancy**: `tenant_id varchar(50) NOT NULL` on every tenant-scoped table,
  with a CHECK constraint (`NOT VALID` + `VALIDATE` pattern for zero-downtime).
- **Money**: `numeric(12,2)`, never float.
- **Timestamps**: `timestamptz` with `CURRENT_TIMESTAMP` defaults.
- **RLS**: every tenant table gets `ENABLE ROW LEVEL SECURITY` +
  `<table>_isolation` policy (`tenant_id = current_tenant_id()`); migration
  `0009_force_rls.sql` adds `FORCE ROW LEVEL SECURITY`; `0060` enrolls every
  remaining table.
- **Idempotency**: partial unique indexes for replay-prone rows:
  `(tenant_id, client_uuid)` on `attendance_marks`, `assessment_results`;
  `(tenant_id, trans_id)` on `mpesa_inbox`; `(tenant_id, mpesa_trans_id)`
  on `payments`.
- **Partitioning**: `audit_events` is `PARTITION BY RANGE (created_at)`
  (monthly partitions, e.g. `audit_events_y2026m10`).

## Entity-relationship diagram (Mermaid)

Derived from `migrations/0001_baseline.sql` and migrations 0003–0065.
Core domain only; every table also carries `tenant_id`.

```mermaid
erDiagram
  users ||--o{ tenant_memberships : "has"
  schools ||--o{ tenant_memberships : "employs"
  users ||--o{ guardians : "may be"
  learners ||--o{ learner_guardians : ""
  guardians ||--o{ learner_guardians : ""
  learners ||--o{ enrolments : "enrols"
  class_groups ||--o{ enrolments : "has"
  grades ||--o{ class_groups : ""
  streams ||--o{ class_groups : ""
  academic_years ||--o{ terms : "contains"
  learners ||--o{ invoices : "billed"
  fee_categories ||--o{ fee_structures : "priced by"
  invoices ||--o{ invoice_lines : "lines"
  invoices ||--o{ payment_allocations : "allocated from"
  payments ||--o{ payment_allocations : "allocated to"
  learners ||--o{ payments : "pays for"
  mpesa_inbox ||--o{ payment_ledger : "allocated by worker"
  learners ||--o{ payment_ledger : "forensic record"
  invoices ||--o{ payment_ledger : "forensic record"
  mpesa_holding_tank ||--o| payments : "resolved to"
  journal_entries ||--o{ journal_lines : "double entry"
  ledger_accounts ||--o{ journal_lines : "posted to"
  learners ||--o{ attendance_registers : "present in"
  attendance_registers ||--o{ attendance_marks : ""
  learners ||--o{ assessment_results : "assessed"
  assessment_events ||--o{ assessment_results : "produces"
  curriculum_versions ||--o{ learning_areas : ""
  learning_areas ||--o{ strands : ""
  strands ||--o{ sub_strands : ""
  learners ||--o{ report_cards : "reported on"
  report_runs ||--o{ report_cards : "generates"
  learners ||--o{ issued_documents : "sealed for"
  invoices ||--o| issued_documents : "may link"
  payments ||--o| issued_documents : "may link"
  schools ||--o{ school_payment_channels : "configured"
  learners ||--o{ rfid_tags : "wears"
  gate_events }o--|| rfid_tags : "scanned"
  outbox ||--o{ outbound_messages : "fan-out"
  users ||--o{ opt_outs : "opts out"
  inkind_items ||--o{ inkind_rates : "priced"
  inkind_items ||--o{ inkind_intakes : "received"
  kitchen_recipes ||--o{ kitchen_requisitions : "used by"
```

## Table groups

### Tenancy and identity (migrations 0000, 0001, 0021, 0042)
- `users` (PK `user_id`), `schools` (PK `tenant_id`), `tenant_memberships`
  (user ↔ tenant with `role`), `staff_profiles` (migration 0042,
  tenant-scoped), `refresh_tokens`, `password_reset_tokens`, `invite_tokens`
  (0022), `otp_challenges`, `login_attempts`, `impersonation_sessions`,
  `guardian_claim_codes`, `devices` (offline sync devices), `opt_outs`,
  `platform_tenant_onboarding` (0021), `plans` (seeded 0029: BASIC 0 /
  STANDARD 9900 / ENTERPRISE 24900), `subscriptions`, `platform_invoices`.

### Learner and academic (0001, 0018, 0040)
- `learners` (unique `(tenant_id, admission_number)` per 0040),
  `learner_status_history`, `learner_remarks`, `learner_guardians`,
  `guardians`, `enrolments`, `class_groups`, `grades`, `streams`,
  `academic_years`, `terms`, `exam_windows`, `node_mappings`.

### Curriculum and assessment (0046, 0047, 0048, 0034)
- `curriculum_versions`, `learning_areas`, `strands`, `sub_strands`,
  `assessment_events`, `assessment_results` (with `client_uuid` idempotency
  and `version` optimistic lock per 0034/0045),
  `assessment_result_history`, `competency_ratings`, `evidence_files`,
  `weighting_profiles`, `knec_tools`, `knec_submission_status`,
  `knec_export_batches`, 8-point CBC levels (0048: BE2..EE1).

### Finance (0001, 0003, 0008, 0038, 0055, 0059, 0061)
- `fee_categories` (global defaults + tenant-owned), `fee_structures`,
  `learner_fee_options`, `invoices` (FSM: DRAFT → ISSUED →
  PARTIALLY_PAID/PAID/OVERDUE/VOID), `invoice_lines`, `payments`
  (idempotent on `(tenant_id, mpesa_trans_id)`), `payment_allocations`
  (unique per `(payment_id, invoice_id)` per 0038), `credits`,
  `adjustments`, `refunds`, `receipt_sequences` (unique per period, 0059),
  `bank_accounts`, `capitation_receipts`, `reconciliation_runs`,
  `school_payment_channels` (one active shortcode per school, 0008),
  `payment_ledger` (append-only forensic ledger, see Part 05),
  `mpesa_transactions`, `mpesa_stk_requests`.

### M-Pesa pipeline (0003, 0058, 0031)
- `mpesa_inbox` (durable webhook inbox; unique `(tenant_id, trans_id)`),
  `mpesa_holding_tank` (unmatched payments; aligned by 0058),
  `mpesa_c2b_events` (webhook facts table with masked MSISDN,
  `ingest_source`), `ledger_events`/`ledger_chain_state` (HMAC-SHA256
  hash chain), `delegated_entry_tokens`.

### Ledger (0013, 0032)
- `ledger_accounts` (chart of accounts; unique `(tenant_id, code)`),
  `journal_entries`, `journal_lines` (debit XOR credit CHECK),
  `chart_of_accounts` seeded per tenant (1010 Paybill Settlement,
  1200 A/R, 2100 Suspense, 4100 Fees Income).

### Comms and outbox (0006, 0024)
- `outbox` (with `next_attempt_at`, `last_error`), `outbound_messages`
  (idempotency keys per 0024), `message_templates`, `broadcasts`,
  `broadcast_recipients`, `email_log`, `delivery_receipts`.

### Compliance and audit (0012, 0033)
- `consent_notices`, `consent_records`, `access_logs`, `dsr_requests`,
  `breach_register`, `dpia_records`, `retention_policies`,
  `audit_events` (partitioned, immutable), `audit_log` (with request
  correlation per 0007).

### Sealed documents (0064, 0065)
- `issued_documents` (PK `doc_id`; `qr_verify_token`, `human_ref_code`,
  `frozen_snapshot` jsonb, `payload_hash` sha256, R2 object keys for
  sealed PDF and signature PNGs, `status` in
  APPROVED_UNRENDERED/SEALED/REVOKED), `document_signatories`,
  `sealed_document_audit`. Public verification via the
  `verify_public_document()` SECURITY DEFINER function (0064).

### Gate and kitchen (0049, 0015, 0016, 0014)
- `gate_devices`, `rfid_tags`, `gate_events`, `gate_policy`;
  `kitchen_recipes`, `kitchen_requisitions`, `inventory_lots`,
  `inkind_items`, `inkind_rates`, `inkind_intakes`.

## Migration history (61 files, 0000–0065)

Key milestones:

| Migration | What it introduced |
|---|---|
| 0000_core_tenancy_bootstrap | users/schools/memberships bootstrap |
| 0001_baseline | full canonical schema (see table groups above) |
| 0002/0009/0030/0060 | RLS hardening waves ending in FORCE RLS everywhere |
| 0003_mpesa_inbox | durable M-Pesa webhook inbox + payment idempotency |
| 0013/0032 | double-entry ledger; append-only `payment_ledger` trigger |
| 0017 | wizard_state |
| 0028 | platform_admin_bypass RLS policies |
| 0047 | KICD curriculum seed |
| 0048 | 8-point CBC performance levels |
| 0058 | holding tank schema alignment |
| 0064/0065 | sealed documents + public verification |

`migrations/archive/` holds the original `slice0`–`slice8` history and must
never be applied to a new database (it describes contradictory schema
generations). `migrations/optional/` holds opt-in hardening.
