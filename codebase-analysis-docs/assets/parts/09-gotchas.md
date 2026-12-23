# Part 09 — Things You Must Know Before Changing Code

## Environment / build

1. **`backend/go.mod` requires Go 1.26**; the offline workspace has
   Go 1.23.5 and cannot download the pinned toolchain
   (`go build ./...` fails at `proxy.golang.org`). Do not "fix" the
   go.mod version just to build locally — the pin is intentional.
   Similarly `frontend/node_modules` is absent and `npm ci` is blocked.
2. **`git push` to origin is unreachable** (github.com DNS fails in this
   workspace). Commits accumulate locally; pushes must be retried later.
3. `backend/internal/handlers/` and `backend/internal/database/` are a
   legacy `net/http` layer (pre-Gin) not registered in
   `backend/cmd/api/server.go`. Do not add new routes there.
4. `backend/apply_*.sh` are historical patch scripts; do not run them on
   a current tree.

## Latent compile issue (verify before any build)

5. `backend/cmd/api/server.go` references `sealed.NewService` /
   `sealed.NewHandler` (route `GET /v/:token`, ~line 360) but the
   import block has **no import of
   `.../backend/internal/sealed`** (verified: 0 matches in the
   `import (...)` block). The file will not compile as written even
   with Go 1.26. Adding the import string to the import block is the
   one-line fix; confirm no other files in `package main` shadow it.
   (Recorded as finding in FEAT-002.)

## Sealed-document handler bug

6. `backend/internal/sealed/public.go` `Handler.VerifyDocument` checks
   `err != nil` first and returns 500 `VERIFICATION_ERROR`, but
   `Service.VerifyDocument` returns a non-nil error for revoked
   documents (`RevokedDocumentError`). Therefore **revoked documents
   return 500, and the 410 `DOCUMENT_REVOKED` branch is unreachable**.
   The 410 contract (also asserted in
   `docs/sealed-public-verification-contract.md` and the frontend
   `fetchPublicSealedDocument` 410 handling) is broken at the handler
   level. Fix: check `errors.As(err, &RevokedDocumentError{})` before
   the generic 500 branch.

## RLS and transactions

7. **Never use `SET LOCAL app.current_tenant_id = $1`** — PostgreSQL
   does not accept bind parameters in `SET`. Always
   `SELECT set_config('app.current_tenant_id', $1, true)` (see
   `backend/internal/db/database.go`).
8. Every request-scoped transaction is owned by
   `TenantTxMiddleware`; handlers get it via
   `middleware.TxFromGin(c)` / `TxFromContext`. Services' `q(ctx)`
   helpers fall back to the pool when no transaction is in context —
   that fallback runs **without tenant context, so RLS hides every
   row** (this exact bug zeroed the value-ledger dashboard once).
9. `schools` is FORCE-RLS; the tenant-status read must set
   `app.current_user_role = 'SAAS_ADMIN'` in its own transaction or it
   sees nothing (pattern in `tenantLicenseStatus`).
10. Backups and admin maintenance need a `BYPASSRLS` connection
    (`ADMIN_DATABASE_URL`); the app role cannot `pg_dump` the
    database.
11. `TenantTxMiddleware` commits only when status < 400 and no gin
    errors — a handler that writes 200 then `c.Error(...)` will
    still roll back. Conversely, streaming a response then failing
    gives the client a success-shaped reply with no committed data
    (idempotency middleware caches the 200 for 24 h — be careful with
    late failures).

## Workers

12. **No HTTP inside a transaction** — the STK pusher, SMS dispatcher
    and outbox worker all claim rows in one transaction, commit, then
    make network calls, and update state in a *second* transaction
    with `set_config('app.current_tenant_id', ...)`. Preserve this
    pattern in new workers.
13. Workers bypass RLS via `SET LOCAL app.worker = 'on'`
    (policy in `migrations/0003_mpesa_inbox.sql`), not via tenant
    context.
14. The outbox worker reads the `outbox` table only (an earlier
    version read a nonexistent `correlation_outbox` and silently
    never dispatched — the constant `tableName` documents this).
15. Allocation failure marks the inbox row `FAILED` with
    `retry_count + 1` but nothing re-queues failed rows
    automatically; the runbook requires manual reset to `PENDING`.

## Idempotency / ETag / 404 quirk

16. `CaptureBodyMiddleware` + Gin's default NoRoute previously
    produced **200 with empty body for unknown routes** (body-capture
    writer bypassed Gin's 404 path). server.go now registers explicit
    `NoRoute`/`NoMethod` JSON handlers — keep them.
17. Idempotency replay caches responses ≤ 64 KB for 24 h keyed by
    tenant+key+method+path. Handlers with side effects that continue
    after 200 (async workers) are *not* protected by this — only the
    HTTP response is.

## M-Pesa

18. Daraja callbacks are **unsigned**; the only auth is the shared
    `X-MPESA-Signature-Token` header (compared against
    `MPESA_WEBHOOK_SECRET` env) or IP allowlist. The server refuses
    to boot in production without one of them.
19. `mpesa_inbox` idempotency is `(tenant_id, trans_id)`; STK
    callbacks resolve tenants via `checkout_request_id`, C2B via
    `school_payment_channels.shortcode_or_account`. There is never
    an "unknown" tenant.
20. The "unmatched payments" flow
    (`backend/internal/finance/mpesa_unmatched.go`,
    `EnableMpesaUnmatched()`) is opt-in and intentionally incomplete
    (no sibling split, no amount ceilings, partial audit). Do not
    enable in production.
21. `payment_ledger` is append-only by trigger (migration 0032);
    never try to UPDATE/DELETE, use compensating negative entries.
22. Holding-tank `Resolve` posts the payment and allocates in the
    same transaction; the runbook's resolve endpoint is
    idempotency-guarded (409 on double resolve).

## Frontend

23. Role groups in `frontend/src/lib/roles.ts` must mirror
    `backend/internal/middleware/roles.go` exactly; a mismatch renders
    a page that then fails every request (comment in the file says
    the same).
24. Access/refresh tokens live only in HttpOnly cookies; never store
    tokens in localStorage. The cached session snapshot
    (`skulapp_session_v1`) is identity-only by design.
25. Stale access cookie on `/auth/login`, `/auth/refresh`,
    `/auth/invite/accept` is treated as "no session" server-side; the
    frontend must keep using `withCredentials` and the single-flight
    refresh, not manual token juggling.

## Migrations

26. Never edit an applied migration file (checksummed); add a new one.
    `repairedChecksums` in `backend/cmd/migrate/main.go` whitelists
    historical corrections — extend it only with the same
    adopt-don't-replay reasoning documented there.
27. `migrations/archive/` describes contradictory schema generations
    and must never be applied. Note the numbering gap (0050–0054,
    0063) and duplicate `0031_` prefix (two different files:
    `0031_auth_lookup_function.sql` and `0031_mpesa_ledger_hardening.sql`
    — lexical order decides which runs first).
28. A tenant with no ledger chart rows refuses in-kind intakes
    (onboarding seeds `ledger_accounts`; see
    `backend/internal/platform/onboarding.go` comment at ~line 127).
29. `cbc` package writes (`RecordAssessmentBatch`) validate
    performance levels 1–8; the 4-band (BE/AE/MC/EE) vs 8-point
    (BE2..EE1) distinction is per migration 0048 and the grading
    settings.

## Secrets hygiene

30. No credentials from `DEMO_LOGINS.txt`, `.env*`, or literal
    password/token values may appear in docs, commits, or logs.
    `devuser`/`bootstrapadmin` print generated passwords once.
