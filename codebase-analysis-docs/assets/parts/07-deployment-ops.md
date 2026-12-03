# Part 07 — Deployment and Operations

Grounding files: `infrastructure/docker/docker-compose.prod.yml`,
`infrastructure/docker/Caddyfile`, `infrastructure/docker/pgbouncer.ini`,
`scripts/deploy.sh`, `scripts/provision_production_server.sh`,
`docs/RUNBOOK.md`, `docs/MONITORING.md`, `docs/SLO.md`, `DBA_DESIGN.md`.

## Stack topology

```
Internet → Caddy (443, TLS, zstd/gzip) → {
  /assets/*  → web (Nginx :80, hashed assets, immutable cache)
  /api/*     → api (Go/Gin :8080)
  /webhooks/* → api
  /health*   → api
}
api → pgbouncer (:6432) → postgres (:5432)
api → redis (:6379)
postgres ← migrations (one-shot job)
```

All containers except Caddy are on the private `internal` Docker network.
Only Caddy publishes ports 80/443. The database and Redis never see
external traffic.

## Containers (docker-compose.prod.yml)

| Container | Image | Role |
|---|---|---|
| `postgres` | postgres:18-alpine | Primary DB, volume `pgdata` |
| `redis` | redis:7-alpine | Rate limits, OTP, idempotency; AOF enabled |
| `migrate` | skulapp-api (entrypoint `/migrate`) | One-shot migration runner |
| `api` | skulapp-api | Go/Gin API |
| `web` | skulapp-frontend (Nginx) | Static SPA files |
| `caddy` | caddy:2 | Reverse proxy, TLS (ACME) |
| `bootstrap` | skulapp-api (profile `tools`) | First admin creation |

## PgBouncer (`infrastructure/docker/pgbouncer.ini`)

- `pool_mode = transaction` — required for `SET LOCAL` to work correctly;
  each request's transaction starts and ends on the same underlying
  Postgres connection.
- `max_client_conn = 200`, `default_pool_size = 20`, `reserve_pool_size = 4`.
- `statement_timeout = 30000` ms, `idle_in_transaction_timeout = 600` s —
  match the application-level guards in `db.guardedConnector.Connect()`.

## Caddy (`infrastructure/docker/Caddyfile`)

- Automatic TLS via ACME (Let's Encrypt/ZeroSSL) for `{$DOMAIN}`.
- Security headers: `Strict-Transport-Security max-age=31536000`,
  `X-Content-Type-Options nosniff`, `X-Frame-Options DENY`,
  `Referrer-Policy no-referrer`.
- `/assets/*`: `Cache-Control public, max-age=31536000, immutable`
  (content-hashed Vite output).
- `index.html`: `no-cache, must-revalidate`.
- `/metrics` returns 404 from Caddy — Prometheus scrape must come from
  the internal network with the `METRICS_TOKEN` bearer.

## Deploy (`scripts/deploy.sh`)

Health-gated; requires `APP_VERSION`, `DOMAIN`, and `infrastructure/docker/.env.prod`:

1. `docker compose build --pull`.
2. Run `migrate` service (checksummed, advisory-locked runner).
3. `docker compose up -d --remove-orphans`.
4. Poll `https://$DOMAIN/health/ready` every 2s up to 60s.
5. If healthy: record `APP_VERSION` in `.deployed_version`.
6. If unhealthy: print last 100 API log lines; if a previous version
   is recorded, roll back by re-applying it and re-starting.

Migrations are forward-only. Take a backup before any deploy that adds
a migration. Rollback cannot undo DDL changes.

## Provision (`scripts/provision_production_server.sh`)

For a fresh Ubuntu/Debian VPS:
1. Install Docker and the Compose plugin.
2. UFW: allow SSH/80/443, block everything else.
3. Generate a fresh `.env.prod` with random Postgres password, JWT
   signing key, and encryption key (via `openssl rand -hex`).
4. Run `scripts/deploy.sh`.

## Observability

- `GET /health` — liveness, no dependencies.
- `GET /health/ready` — readiness (Postgres ping + Redis ping); returns
  503 with `dependency` field if either is down.
- `GET /metrics` — Prometheus text format; `METRICS_TOKEN` bearer
  required; blocked at Caddy for public traffic.
- Request logs: structured JSON on stdout, `request_id`, `tenant_id`,
  route, status, latency. All containers routed to stdout → collected
  by Compose logging driver.
- Caddy logs: JSON format on stdout.

## Backup and restore (scripts/)

- `scripts/backup.sh`: runs `pg_dump` via `DATABASE_URL` with `BACKUP_DIR`.
- `scripts/verify_backup.sh <dump>`: verifies checksum, then restores
  to a throwaway database.
- `scripts/restore.sh <dump>`: `pg_restore --clean --if-exists
  --single-transaction` after checksum check; stop API first.
- RPO/RTO targets (from `DBA_DESIGN.md`): payments/invoices RPO ≈ 0
  (synchronous standby on RDS), RTO ≤ 1h; other data RPO ≤ 15 min,
  RTO ≤ 4h; audit: RPO ≤ 24h, 7-year retention.
- Backups must run as `ADMIN_DATABASE_URL` with `BYPASSRLS` (the app
  role is a non-owner subject to FORCE RLS; `pg_dump` fails otherwise).

## SLO and monitoring (docs/SLO.md, docs/MONITORING.md)

- `docs/SLO.md` documents target SLOs (read by deployers).
- `docs/MONITORING.md` covers alert thresholds and runbook pointers.
- Key alerts: `/health/ready` returning non-200 (paging), Prometheus
  counter anomalies on 5xx, outbox backlog depth, M-Pesa unmatched
  payment age.

## Common operational tasks

| Situation | Action |
|---|---|
| DB down (503) | `docker compose logs --tail=200 postgres`; check disk (`df -h`); restart after clearing disk |
| Redis down | Restart; login/rate-limited routes fail closed until it recovers |
| M-Pesa callback failure | Check `mpesa_inbox` for `PENDING`/`FAILED` rows; verify shortcode in `school_payment_channels`; verify token header matches `MPESA_WEBHOOK_TOKEN` |
| Outbox backlog | `SELECT status, count(*) FROM outbox GROUP BY status`; fix consumer; set stuck rows `PENDING` with `next_attempt_at = now()` |
| Rotate JWT key | Update `JWT_SIGNING_KEY` in `.env.prod`, restart API; all sessions log out (expected) |
| Rotate encryption key | Take a backup first; write a re-encryption migration; never rotate casually |
| First admin on fresh DB | `docker compose run --rm bootstrap` |
| Run migrations only | `docker compose run --rm migrate` |
