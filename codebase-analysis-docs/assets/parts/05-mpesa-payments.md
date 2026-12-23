# Part 05 — M-Pesa Payments, Holding Tank, and Forensic Ledger

Grounding documents: `MPESA_FORENSIC_LEDGER_SPEC.md`,
`docs/mpesa-callback-durability-grounding.md`, `docs/RUNBOOK.md`,
`migrations/0003_mpesa_inbox.sql`, `migrations/0031_mpesa_ledger_hardening.sql`,
`migrations/0032_append_only_ledger_enforcement.sql`.

## Why the design is inbox-first

Safaricom Daraja callbacks are unsigned HTTP POSTs that get retried. The
system therefore persists every callback to a durable inbox table before
doing anything else, acknowledges Safaricom with 200, and lets a background
worker do the money-moving work. The unique `(tenant_id, trans_id)` key
makes a redelivered callback a no-op.

## Payment sequence (Mermaid)

```mermaid
sequenceDiagram
  participant P as Parent handset
  participant A as API
  participant D as Daraja
  participant DB as PostgreSQL
  participant W as Workers
  P->>A: POST /finance/parent/mpesa/stk-requests (invoice, amount)
  A->>DB: INSERT mpesa_stk_requests (status=PENDING)
  A-->>P: 202/200 (request accepted)
  W->>DB: claim PENDING rows (FOR UPDATE SKIP LOCKED), mark SENDING
  W->>D: InitiateSTKPush (OAuth cached, Password=base64(shortcode+passkey+ts))
  W->>DB: store checkout_request_id (separate short tx, tenant ctx set)
  D->>P: STK prompt on phone; user enters PIN
  D->>A: POST /webhooks/mpesa/stk (callback, token/IP auth)
  A->>DB: INSERT mpesa_inbox ON CONFLICT DO NOTHING (idempotent)
  A-->>D: 200 ResultCode:0 (ack within 15ms budget)
  W->>DB: allocation worker picks PENDING inbox row
  W->>DB: resolve learner by admission number (bill_ref_number)
  W->>DB: allocate across oldest invoices (FSM transition)
  W->>DB: INSERT payment_ledger + journal_lines (Dr 1010 / Cr 1200)
  W->>A: outbox event → SMS receipt to parent (opt-out honored)
```

## C2B (paybill) flow

`finance.MpesaHandler.HandleC2BConfirmation` (backend/internal/finance/mpesa_handler.go):

1. Constant-time compare of `X-MPESA-Signature-Token` header against
   `MPESA_WEBHOOK_SECRET` (server refuses to boot in production without
   `MPESA_WEBHOOK_TOKEN` or `MPESA_ALLOWED_IPS` — Daraja callbacks are
   unsigned, so token or IP allowlist is the only authentication).
2. Resolve tenant from `school_payment_channels` by
   `business_short_code` (never an "unknown" tenant fallback).
3. `INSERT INTO mpesa_inbox ... ON CONFLICT (tenant_id, trans_id) DO NOTHING`.
4. Ack 200 immediately.

The STK callback handler (`HandleSTKCallback`) resolves the tenant via the
`mpesa_stk_requests.checkout_request_id`, then on `ResultCode == 0` extracts
MpesaReceiptNumber/Amount/PhoneNumber from CallbackMetadata and inserts into
`mpesa_inbox` the same way, marking the STK request `COMPLETED` (or
`FAILED` on non-zero result codes).

## STK Push (backend/internal/daraja/stk.go)

- `GetOAuthToken` caches the Daraja OAuth token in memory, refreshed
  5 minutes before expiry.
- `InitiateSTKPush` reads `MPESA_SHORTCODE`, `MPESA_PASSKEY`,
  `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`,
  `MPESA_STK_CALLBACK_URL`, `MPESA_ENV` from the environment.
- Sandbox vs production base URL is chosen by `MPESA_ENV != "production"`.
- Amounts are normalized to validated decimal strings (never float)
  before `numeric(12,2)` storage.

## Allocation worker (backend/internal/finance/allocation_worker.go)

- 15s tick; batches of 20; `FOR UPDATE SKIP LOCKED`; per-row
  `set_config('app.current_tenant_id', tenant, true)`.
- Learner resolution by `bill_ref_number` (admission number).
- Invoice selection locked in `due_date ASC` order (deterministic
  deadlock avoidance), invoice FSM (`invoice_fsm.go`) validates each
  ISSUED → PARTIALLY_PAID → PAID transition with exact-decimal
  `money.Money` arithmetic.
- Every allocation writes an immutable `payment_ledger` row:
  `(tenant_id, inbox_id, receipt_number, student_id, invoice_id, amount,
  balance_before, balance_after, allocated_by='SYSTEM_WORKER')`.

## Holding tank (backend/internal/holdingtank)

- Rows in `mpesa_holding_tank` with `status='UNMATCHED'`.
- `List` (finance staff) and `Resolve` (finance staff): resolve posts a
  `payments` row (source MPESA, reference prefixed `TANK-`) and
  auto-allocates to the learner's oldest outstanding invoices via
  `payment_allocations`.
- Opt-in "unmatched payments" flow in
  `backend/internal/finance/mpesa_unmatched.go` moves unmatchable inbox
  rows to `UNMATCHED`; the runbook marks this flow intentionally
  unfinished (no sibling split, amount ceilings, or full audit
  commentary) and it must not be enabled in production as-is.
- `delegated_entry_tokens`: PIN + class-scoped tokens for kiosk/gate
  devices; create/list/revoke/validate endpoints.

## Forensic ledger

- `payment_ledger` is append-only: migration 0032 adds a
  `BEFORE UPDATE OR DELETE` trigger `prevent_ledger_mutation` that raises
  an exception; the amount CHECK allows negatives (compensating
  reversals) but never zero.
- `ledger_events` is hash-chained per tenant:
  `hash(n) = HMAC-SHA256(secret, seq(n) | prev_hash | CANON(event))`,
  with `ledger_chain_state.last_seq/last_hash` guarded by
  `SELECT ... FOR UPDATE` inside one transaction so concurrent ingests
  cannot fork the chain. The HMAC secret lives in `app_secrets`
  (or `LEDGER_HMAC_KEY` env in production).
- `GET /finance/ledger/verify` recomputes the entire chain from GENESIS
  and reports `{valid, depth, broke_at, chain_head.integrity}`.
- Double-entry: `ledger_accounts` (1010 M-Pesa Paybill Settlement,
  1200 A/R — Education, 2100 Suspense — Unallocated Receipts,
  4100 Tuition & Other Fees Income) and `journal_lines` with a
  debit-XOR-credit CHECK. Ingest with a match: Dr 1010 / Cr 1200;
  ingest unmatched: Dr 1010 / Cr 2100; resolve: Dr 2100 / Cr 1200.
- Orphan auto-resolver: ADM-number normalization on the bill reference
  (ADM8821 / ADM 0882 / adm-0882 all match) for exact hits; otherwise
  name-similarity (Levenshtein ≤ 28% edit distance over student and
  guardian name tokens) with a 40% threshold; top-5 ranked suggestions;
  below threshold it demands manual allocation rather than silently
  posting. Resolve is idempotency-guarded (second resolve → 409).

## Sealed documents and payment receipts

- `issued_documents` (migration 0065) seals a receipt/report with
  signatory PNGs and a sealed PDF (R2/S3 object keys), a
  `payload_hash`, and a 36-char `qr_verify_token`.
- `GET /v/:token` (public, 120 req/min per IP) calls the
  `verify_public_document()` SECURITY DEFINER function and returns a
  zero-PII `PublicDocument` (doc_id, tenant_id, doc_type,
  human_ref_code, status, sealed_at, revoked_at, reason). Revoked
  documents map to 410 Gone; unknown tokens to 404.

## Failure handling

- Safaricom retry → idempotent inbox insert.
- Worker crash mid-batch → rows still PENDING (SKIP LOCKED released on
  rollback).
- Duplicate STK request with same key → idempotency middleware replay
  (Redis).
- Unresolved tenant for shortcode → 400 to Safaricom (not persisted).
- Rate-limited callback path? No — `/webhooks/*` deliberately bypasses
  the tenant Redis limiter so a Redis outage cannot drop M-Pesa money.
