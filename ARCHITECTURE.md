# Architecture

Termly is one deployable unit for about 10 schools: a Go API, a React SPA, one
PostgreSQL 18 database and one Redis 7 instance, all on a single VPS behind
Caddy. This file explains how the parts fit. Operational steps live in
[docs/RUNBOOK.md](docs/RUNBOOK.md) and capacity notes in
[docs/INFRA.md](docs/INFRA.md).

## Components

| Component | Path | Role |
| --- | --- | --- |
| API | `backend/cmd/api` | HTTP server (Gin), auth, domain handlers, background workers. |
| Migrator | `backend/cmd/migrate` | Checksummed, advisory-locked migration runner; optional demo seed. |
| Domain packages | `backend/internal/<domain>` | Business logic per domain (learner, finance, assessment, mpesa, reports, ...). |
| SPA | `frontend/` | React 18 + TypeScript + Vite, installable PWA with offline queue. |
| Schema | `migrations/` | `0001_baseline.sql` plus 80 incremental migrations. |
| Production stack | `infrastructure/docker/` | Compose services: postgres, redis, migrate, api, web, caddy, optional uptime-kuma. |
| Scripts | `scripts/` | Deploy, rollback, backup, restore verification, VPS provisioning. |

## Request path

```
browser / PWA  ──HTTPS──▶  Caddy (TLS, HSTS, security headers)
                              ├─ /assets/*, /      ─▶  web (nginx: built SPA)
                              ├─ /api/v1/*, /health* ─▶ api (Go :8080)
                              └─ /webhooks/*         ─▶ api (Go :8080)
                                                           │
                                                           ├─▶ PostgreSQL 18 (private network, RLS)
                                                           └─▶ Redis 7 (rate limits, refresh tokens)
```

Caddy is the only service that publishes ports. The API and web containers are
reachable only on the private Docker network.

## Multi-tenancy

- `schools` is the tenant root. `users` is global; `tenant_memberships` links
  users to schools with a role.
- Tenant-owned rows carry `tenant_id VARCHAR(50)`.
- RLS is enabled and forced on every tenant table. The transaction middleware
  sets `app.current_tenant_id`, `app.current_user_id` and, for platform staff,
  `app.current_user_role` with transaction-local `set_config`.
- Platform administrators get a narrow bypass policy for the operator console.
- Every school can have its own host (`<school>.termly.co.ke`). The API locks
  that host to its school on login and membership operations; the SPA reads the
  school code from the host.
- Row-level security is tested in CI through a non-superuser role.

## Authentication

- Argon2id password hashes.
- 15-minute access JWT, 30-day rotating refresh token stored in Redis and
  PostgreSQL. Issuer and audience are validated.
- HttpOnly cookies plus a CSRF double-submit header for cookie-authenticated
  mutations. The API also accepts bearer tokens from the SPA.
- Login rate limits, lockouts and recovery limits are Redis-backed and
  fail closed.
- Password recovery: three security questions, or a one-time code issued by a
  platform administrator after verification.

## Domain notes

- **Money:** `NUMERIC` in Postgres and `money.Decimal` in Go. JSON responses
  use decimal strings. Invoice, payment, allocation and ledger entries are
  append-only in normal operation.
- **M-Pesa:** callbacks land in a durable inbox, then a worker allocates them
  idempotently on `(tenant_id, trans_id)`. STK pushes are recorded and retried
  by a separate worker.
- **Outbox:** asynchronous events use an outbox table with
  `FOR UPDATE SKIP LOCKED`, attempt counts and backoff.
- **Assessment:** CBC results are stored as events with history, not
  overwritten.
- **Report cards:** fixed PDFs are generated on the server from the stored
  card row.
- **Offline:** a service worker caches the app shell and an IndexedDB queue
  replays writes to `/sync/push`.

## Background workers

Started in the API process: M-Pesa inbox and STK workers, allocation worker,
outbox dispatcher, subscription worker and retention worker. They use
`FOR UPDATE SKIP LOCKED` so a second API instance would not double-process.
The current deployment runs one API instance.

## Observability

- One structured JSON log line per request via `log/slog` (method, path, route,
  status, latency, request ID, tenant ID, client source).
- `/metrics` exposes Prometheus counters and latency histograms, protected by
  `METRICS_TOKEN`, with `/metrics` blocked at Caddy.
- `/health` and `/health/ready` check PostgreSQL and Redis.
- Graceful `SIGTERM` shutdown with an in-flight drain.
- Uptime Kuma is an optional Compose profile for uptime and certificate alerts.

## Deployment

- `infrastructure/docker/docker-compose.prod.yml` is the only production path.
- `scripts/deploy.sh` builds images, runs migrations in a one-shot service,
  starts the API behind a health gate and keeps the previous image tag for
  rollback. `.github/workflows/deploy.yml` runs the same flow for staging and
  production when the environment secrets exist.
- Nightly `pg_dump -Fc` backup with checksum, optional age encryption, optional
  S3/R2 upload and 14-day local retention. On the VPS,
  `scripts/backup_compose.sh` runs from cron at 02:15. CI restores a real dump
  on every push.

## Why one VPS for 10 schools

Ten schools with roughly 300 to 1,000 learners each fit comfortably in 4 vCPU
and 8 GB RAM. The API pool is capped at 20 connections per instance, which
stays well below PostgreSQL's default 100. Add a replica, PgBouncer or a second
API instance only when measured CPU, connection use or p95 latency requires
it (see `docs/INFRA.md`).
