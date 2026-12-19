# M-Pesa callback durability: grounding and open Daraja confirmations

## What the repo already does

- C2B and successful-STK callbacks write raw payload into `mpesa_inbox` with
  `ON CONFLICT (tenant_id, trans_id) DO NOTHING` in
  `backend/internal/finance/mpesa_handler.go`.
- The handler returns a structured ack immediately:
  `{"ResultCode":0,"ResultDesc":"Accepted"}`.
- Raw payload is stored before downstream allocation.
- Allocation is done by a background worker in `backend/internal/finance/allocation_worker.go`
  and by the manual reconcile path in `backend/internal/finance/mpesa_events.go`.
- Production fails closed if neither `MPESA_WEBHOOK_TOKEN` nor `MPESA_ALLOWED_IPS` is set
  in `backend/cmd/api/server.go`.
- Every callback route uses `mpesa.CallbackAuthorised`: it compares
  `X-Webhook-Token` against `MPESA_WEBHOOK_TOKEN`, and when `MPESA_ALLOWED_IPS`
  is set it also requires the caller's IP to be in that list.
- Webhook paths are excluded from the tenant rate limiter in `backend/cmd/api/server.go`.

## What the source write-ups repeatedly emphasize

- TransID is the uniqueness key; treat it as such and short-circuit duplicates.
- Expect duplicate callbacks; a handler that is not safe to run twice is not ready.
- Acknowledge fast with the structured response; process after.
- Log/store the raw body before parsing so a parsing bug never loses a payment.
- Never trust BillRefNumber; build an unmatched-payments queue.
- Respond first, process later.
- Production needs valid HTTPS with a full chain and auto-renewal.
- Missed callbacks must be recoverable through statement import or a nightly reconciliation
  fallback; do not rely on retry behavior alone.
- Some retry behavior is inconsistently documented; plan for the case where retries do not
  arrive.

## Where the repo aligns

- Idempotency on `(tenant_id, trans_id)` matches the TransID advice.
- Fast structured ack matches the respond-first advice.
- Raw payload storage before allocation matches the store-first advice.
- Background allocation plus manual reconciliation matches the process-later advice.
- Missed-callback recovery now has an explicit second path: `POST /finance/reconciliation/statement-import`
  (`backend/internal/finance/mpesa_statement.go`) parses a Safaricom M-Pesa statement CSV and writes
  completed `Paid In` rows into `mpesa_inbox` with the same `(tenant_id, trans_id)` idempotence as the
  live callback. Withdrawals, failed/reversed rows and zero amounts are skipped; `dry_run` reports
  counts without writing. The Reconciliation page exposes this as **Import M-Pesa statement**
  (paste CSV or choose the exported file), and unmatched/failed receipts stay visible in the
  M-Pesa Ledger where a bursar can reconcile them to a learner.
- Stale STK requests left `PENDING`/`SENDING` for more than 24 hours are marked `EXPIRED` by the
  STK worker, so the ledger does not show a live prompt that can no longer be confirmed on a handset.
  A late success callback still records the receipt normally.
- Fail-closed webhook config in production matches the callback-perimeter advice.
- Webhook paths excluded from the tenant limiter match the advice that callbacks should not
  depend on another subsystem being up.

## Where the repo is still incomplete for production durability

- Payments that cannot be auto-matched stay as `FAILED` in `mpesa_inbox` and show as
  `NEEDS REVIEW` in the M-Pesa Ledger, where a bursar reconciles them to a learner. There is not
  yet a separate `UNMATCHED` status enum; the existing FAILED/SUSPENSE states carry that meaning.
- A nightly Daraja Transaction Status query fallback is still not wired as a reviewed
  production path. The supported recovery path is statement import plus the manual ledger.
- Statement import has unit tests for parsing (amount, date, status, withdrawals, malformed rows),
  but the insert-and-allocate round trip has not been exercised against a live PostgreSQL instance
  in this environment. Live Daraja callback delivery is also unverified.
- Callback-health/runbook monitoring is mentioned in the router note, but it is not yet a
  concrete operational workflow tied to the reconciliation surface.

## What still needs live Daraja confirmation

- Whether the live Daraja callback can send the custom `X-Webhook-Token`
  header. If it cannot, use `MPESA_ALLOWED_IPS` with Safaricom's egress IPs.
- Whether production callbacks require HTTPS and a specific certificate setup in this
  project's hosting environment.
- Whether the production shortcode URLs are registered exactly as the app expects.
- Any callback retry window or behavior that affects how long the app must retain
  `PENDING`/`UNMATCHED` rows before manual reconciliation is required.
- Any Validation URL availability and ResponseType behavior for this shortcode.

## Recommended next slice

1. Add an `UNMATCHED` inbox status and a guarded bursar resolution endpoint.
2. Add integration tests proving:
   - duplicate callbacks for the same TransID do not duplicate inbox rows or allocations;
   - raw payload is stored before parsing;
   - replaying a stored raw payload resolves to the same result.
3. Tighten the reconciliation docs to call out unmatched payments and the nightly fallback
   explicitly.

This note is a grounding document, not a claim that the live Daraja plumbing is verified.
