# Part 02 — Architecture

## System architecture (Mermaid)

```mermaid
graph TD
  Browser["Browser / PWA (React SPA)"]
  Caddy["Caddy reverse proxy\n(TLS, rate-limit header, /v/:token)"]
  PgBouncer["PgBouncer\ntransaction pool :6432"]
  API["Go / Gin API\n:8080\nbackend/cmd/api/server.go"]
  PG["PostgreSQL 18\n(RLS enforced)"]
  Redis["Redis\n(rate limits, idempotency,\nOTP, tenant status)"]
  Workers["Background workers\n• Allocation (15s)\n• STK pusher (10s)\n• Outbox/SMS (2s)\n• SMS outbound (15s)"]
  Daraja["Safaricom Daraja API\n(STK push + OAuth)"]
  SMTP["Email (SMTP)"]
  SMS["SMS provider"]

  Browser -->|HTTPS| Caddy
  Caddy -->|HTTP| API
  API --> PgBouncer
  PgBouncer --> PG
  API --> Redis
  Workers --> PgBouncer
  Workers --> Daraja
  Workers --> SMS
  Daraja -->|webhook callback| Caddy
  API --> SMTP
  API --> SMS
```

## Request lifecycle (middleware chain)

Every HTTP request traverses the following middleware stack (registered in
`backend/cmd/api/server.go`):

1. `gin.Recovery()` — panic-safe.
2. `RequestIDMiddleware()` — generates or propagates `X-Request-ID`.
3. `RequestLogger()` — structured JSON logs (tenant_id, route, latency).
4. `MetricsMiddleware()` — Prometheus counters.
5. `SecurityHeaders()` — HSTS, CSP, X-Frame-Options etc.
6. `CORS()` — single allowed origin from `CORS_ALLOWED_ORIGIN` env.
7. `BodyLimit(2MB)` — rejects payloads above 2 MiB.
8. `TenantContextMiddleware(jwtManager, database)` — extracts and verifies
   JWT (bearer header or `access_token` HttpOnly cookie + CSRF check),
   writes `tenant_id`, `user_id`, `roles` into the gin context. Stale
   cookie on session-establishing paths (`/auth/login`, `/auth/refresh`,
   `/auth/invite/accept`) is treated as "no session" rather than 401.
9. `TenantTxMiddleware(db, redis)` — if a tenant_id is set:
   a. Checks tenant suspension status (Redis L1 → process-local L2 → DB).
      Returns 403 for `SUSPENDED` tenants.
   b. Opens a `sqlx.Tx` via PgBouncer.
   c. `SELECT set_config('app.current_tenant_id', $1, true)` — activates
      per-transaction RLS.
   d. For platform admins: also sets `app.current_user_role = 'SAAS_ADMIN'`.
   e. For read-only impersonation tokens: `SET TRANSACTION READ ONLY`.
   f. After handler returns: commits on success (status < 400, no errors),
      rolls back otherwise.
   g. The transaction is stored in context (via `WithTx`) and in the gin
      context (`"tx"`) so handlers retrieve it with `TxFromGin(c)`.
10. `IdempotencyMiddleware(redis)` — POST/PUT/PATCH/DELETE requests carrying
    `X-Idempotency-Key` are replay-protected (24h Redis TTL). Oversized
    responses (>64KB) are streamed without caching.
11. `CaptureBodyMiddleware()` + `CacheControlMiddleware()` — buffers GET
    responses to compute ETag and answer `If-None-Match` with 304.
12. Per-route: `RequireAuthGin(jwtManager)` and `RequireRole(roles...)` for
    authenticated groups.
13. Redis rate limiters:
    - Global tenant limiter: 600 req/min per tenant (or IP if anonymous),
      skipped on `/health`, `/health/ready`, `/metrics`, `/webhooks/*`.
    - Auth limiter: 600 req/min per client IP on `/api/v1/auth/*`.
    - Sealed-doc limiter: 120 req/min per IP on `GET /v/:token`.

## Tenant isolation model

RLS is the last line; two additional guards sit before it:

1. **TenantTxMiddleware** sets `app.current_tenant_id` transaction-locally
   (`true` = session-local scope; can't survive COMMIT to the next request
   on a pooled connection).
2. **Handlers** still keep explicit `WHERE tenant_id = $n` predicates as
   defence-in-depth.
3. **RLS policies** (`<table>_isolation`): `tenant_id = current_tenant_id()`.
   FORCE ROW LEVEL SECURITY added in migration 0009 makes the table owner
   also subject to the policies. Worker sessions bypass with `SET LOCAL
   app.worker = 'on'`.
4. **Platform admin bypass**: migrations 0028/0030 add
   `platform_admin_bypass` policies keyed on
   `current_setting('app.current_user_role','true') IN ('SAAS_ADMIN','SUPER_ADMIN')`.

Important: `SET LOCAL` does not accept bind parameters in PostgreSQL, so
`set_config('app.current_tenant_id', $1, true)` is used throughout.
Backups must run as a `BYPASSRLS` superuser (not as the app role).

## Background workers

All workers start in `server.go`'s `Run()` function and share a
`context.WithCancel` context cancelled on shutdown signal. They run as
goroutines; there is no worker framework.

### Allocation worker (`backend/internal/finance/allocation_worker.go`)
- Interval: 15 seconds.
- Picks up `mpesa_inbox` rows with `status = 'PENDING'` via `FOR UPDATE
  SKIP LOCKED` (batch 20).
- Sets tenant context per row (`set_config`), matches by `bill_ref_number`
  (admission number), applies payments to oldest outstanding invoices via
  the invoice FSM, writes `payment_ledger` entries (immutable).
- Marks rows `PROCESSED` or `FAILED` with `retry_count++`.

### STK pusher (inlined in `server.go` ~line 192)
- Interval: 10 seconds.
- Picks up `mpesa_stk_requests` with `status = 'PENDING'` and no
  `checkout_request_id` (batch 25, `FOR UPDATE SKIP LOCKED`).
- Claims rows as `SENDING` inside a transaction, then **commits before
  calling Daraja** (no HTTP-in-tx).
- Calls `daraja.MpesaService.InitiateSTKPush`, updates the row with
  `checkout_request_id` / error in a fresh short transaction with tenant
  context.

### Outbox dispatcher (`backend/cmd/api/outbox_dispatcher.go` +
`backend/internal/outbox/worker.go`)
- Interval: 2 seconds.
- Reads `outbox` table (`status IN ('PENDING','FAILED')` and
  `attempt_count < 5`) with `FOR UPDATE SKIP LOCKED`.
- Claims batch with a 2-minute `next_attempt_at` lease (prevents duplicate
  dispatch on worker crash).
- Dispatches outside transaction, records `DELIVERED` or increments
  `attempt_count` with exponential backoff.

### SMS outbound dispatcher (inlined in `server.go` ~line 383)
- Interval: 15 seconds.
- Reads `outbound_messages` where `status = 'QUEUED'` and `channel = 'SMS'`
  (batch 50, `FOR UPDATE SKIP LOCKED`).
- Marks claimed rows `SENDING`, commits, then sends outside transaction.
- Respects opt-outs (checks `opt_outs` joined to `guardians` and `users` by
  phone number before dispatch).
- Sets `status = 'SENT'`, `'FAILED'`, or `'SKIPPED'` (opted out).

## Auth and JWT

- `JWTManager` (`backend/internal/auth/jwt.go`): HMAC-SHA256 signed JWTs,
  issuer `skulapp`, audience `skulapp-api`.
  - Access token: 15-minute TTL, claims include `user_id`, `tenant_id`,
    `roles[]`, `token_type: "access"`, optional `read_only: true`.
  - Refresh token: 30-day TTL, claims include `token_type: "refresh"`.
- `ParseAccessToken`: checks `Authorization: Bearer` header first; falls
  back to HttpOnly `access_token` cookie.
- Cookie mode uses a separate `X-CSRF-Token` header (double-submit pattern,
  checked in `TenantContextMiddleware` for unsafe methods on non-
  session-establishing paths).
- OTP: `backend/internal/auth/otp.go` — time-limited 6-digit codes delivered
  via SMS (stdout in dev).
- Refresh: `backend/internal/auth/refresh.go` — rotates refresh token,
  invalidates old one via Redis blocklist.
- Password reset: OTP path, security-questions path, platform-admin
  support-code path.
- Invites: `backend/internal/auth/` — token stored in `invite_tokens`;
  `POST /auth/invite/accept` creates/links user and returns token pair.
- Tenant switch: a user with memberships in multiple tenants can call
  `POST /auth/tenant/switch` to get a new token pair scoped to a different
  tenant.

## Migrations and versioning

- Runner: `backend/cmd/migrate/main.go`. Applies `*.sql` files in the root
  `migrations/` directory in lexical order inside individual transactions.
- Records each applied file in `schema_migrations(filename, checksum,
  applied_at)`; editing an applied file aborts the run.
- Advisory lock prevents concurrent migrators.
- `repairedChecksums` map in `main.go`: files that had to be corrected in
  place have their old checksums whitelisted for adoption (checksum is
  updated, file not re-applied).
- `-seed` flag applies `migrations/seed/*.sql` for demo data.
- `-baseline` records `0001_baseline.sql` as applied without running it
  (only for databases created from that baseline before the checksummed
  runner existed).
