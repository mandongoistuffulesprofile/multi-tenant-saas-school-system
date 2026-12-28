# Infrastructure

Single VPS, Docker Compose, Caddy automatic TLS (D8). No Kubernetes before 50+ schools.

## Host

- Ubuntu 24.04 LTS, 4 vCPU / 8 GB RAM minimum for the API, Postgres and Redis.
- 100 GB SSD; Postgres data and backups on the same volume is acceptable only with off-host copies.
- Docker Engine 26+ with Compose v2.
- UFW: allow 22 (restricted), 80, 443. Close 5432, 6379 and 8080.
- Create a non-root deploy user in the `docker` group. Do not run the stack as root except through Docker.

## DNS and TLS

Point an A/AAAA record at the VPS. Caddy obtains and renews certificates automatically; ports 80/443 must be reachable. HSTS is set by Caddy. Renewal failures appear in `docker compose logs caddy`.

### School subdomains

Each school is served from `<subdomain>.<PLATFORM_DOMAIN>`. For the production
domain `termly.co.ke`, a school such as `mandongoi` is served from
`mandongoi.termly.co.ke`. Set `PLATFORM_DOMAIN=termly.co.ke` (the domain that
carries the wildcard record), and `DOMAIN` to the address the platform itself
answers on, for example `app.termly.co.ke`.

The API resolves the school from the request host. `X-Forwarded-Host` wins when
present; `Host` is used otherwise. `PLATFORM_DOMAIN` is the canonical setting.
When it is unset the API uses the host of `APP_BASE_URL` (or `DOMAIN`) with a
leading `app.` or `www.` removed. `/health/ready` reports the effective value as
`platform_domain`. If none of these gives a domain, school sign-in on a
non-local host answers 503 `PLATFORM_DOMAIN_NOT_CONFIGURED`.

Host rules enforced by the API and the SPA:

- A school host (`<school>.<PLATFORM_DOMAIN>`) only signs in to that school and
  only lists that school's membership. An unknown school host answers 404
  `SCHOOL_NOT_FOUND`; the SPA shows "School not found".
- A platform host (the apex, or `www`, `app`, `api`, `admin`, `platform`,
  `static`) only opens platform sessions (`SAAS_ADMIN`/`SUPER_ADMIN` or the
  internal `platform-ops` tenant). A school account is sent to its school host
  with 403 `USE_SCHOOL_ADDRESS`.
- Invite and password-reset links use `https://<school>.<PLATFORM_DOMAIN>`.
- School subdomains created through the platform console are 3 to 30 lower-case
  letters, digits or hyphens, no hyphen at either end, and never a reserved
  label or `platform-ops`.

Live deployment uses Cloudflare in front of Render: Cloudflare Pages serves the
SPA on `termly.co.ke` and the wildcard `*.termly.co.ke`; the Cloudflare Worker
sends `/api/*` on any host to `https://api.termly.co.ke` with the public host in
`X-Forwarded-Host`; Render runs the Go API. The Worker source is
`infrastructure/cloudflare/worker.js`.

#### VPS + Caddy deployment

1. DNS: `A` record for `DOMAIN` and a wildcard `A` record `*.<PLATFORM_DOMAIN>`
to the same address. One wildcard record covers every school, including schools
created later. For `termly.co.ke`, the production values are:

```
DOMAIN=app.termly.co.ke
PLATFORM_DOMAIN=termly.co.ke
```

2. TLS: stock Caddy cannot issue one certificate for `*.<PLATFORM_DOMAIN>`; a
wildcard certificate needs DNS-01 (`tls { dns <provider> ... }` with a Caddy
build that has the DNS provider module). The supported production setup is one
certificate per school host over HTTP-01, listed in `COMPLEMENT_HOSTS`:

```
COMPLEMENT_HOSTS=mandongoi.termly.co.ke kitui-central.termly.co.ke
```

The `Caddyfile` site address is `{$DOMAIN} {$COMPLEMENT_HOSTS}`, so every host
in that list gets its own certificate and automatic renewal. Add a school host
to `COMPLEMENT_HOSTS` in `.env.prod` when the school is onboarded, then
recreate the `caddy` service. Exact commands, DNS checks and verification are
in `docs/RUNBOOK.md`, section "Serve school subdomains on termly.co.ke
(COMPLEMENT_HOSTS)".

A custom Caddy build with a DNS provider can use wildcard DNS-01 instead and
needs no list edit per school. That needs provider credentials and a custom
image; the default stack does not use it.
3. Sign-in: a visitor on a school subdomain gets that school code filled in on
   the sign-in screen. The code is read by stripping `PLATFORM_DOMAIN` from the
   address; `www`, `app`, `api`, `admin`, `platform` and `static` are not schools.
4. The SPA is built with `PLATFORM_DOMAIN` inlined, so changing it needs a
   rebuild of the `web` image, not just a restart.

## Layout

`infrastructure/docker/docker-compose.prod.yml` runs:

| Service | Exposure |
| --- | --- |
| `postgres` | private network only; named volume `pgdata` |
| `redis` | private network only; AOF enabled |
| `migrate` | one-shot, exits before the API starts |
| `api` | private; `/health/ready` healthcheck |
| `web` | private nginx serving the built SPA |
| `caddy` | public 80/443 |

Only Caddy has a `ports:` mapping.

## Secrets

`infrastructure/docker/.env.prod` is 0600 and never committed. Required: `DATABASE_URL`, `REDIS_URL`, `ADMIN_DATABASE_URL`, `BACKUP_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_DEFAULT_REGION`, `AWS_ENDPOINT_URL`, `JWT_SIGNING_KEY`, `MPESA_WEBHOOK_TOKEN`, `METRICS_TOKEN`, `DOMAIN`, `PLATFORM_DOMAIN`. `DATABASE_URL_UNPOOLED` is the direct URL used for migrations, backups and one-shot tools when `DATABASE_URL` is pooled. `AWS_ENDPOINT_URL` may be blank for AWS S3. For the bundled Postgres, `POSTGRES_PASSWORD` must match the password in `DATABASE_URL`. For an external database, set `DATABASE_URL` to the provider URL; `POSTGRES_PASSWORD` is still required to start the bundled Postgres container, but the API does not use it. Rotate JWT by restarting; every user signs in again.

## M-Pesa

The API reads these settings from `.env.prod`:

| Key | Use |
| --- | --- |
| `MPESA_SHORTCODE` | Paybill or till number used for STK pushes and C2B registration. |
| `MPESA_PASSKEY` | Daraja passkey for the shortcode. |
| `MPESA_CONSUMER_KEY` | Daraja app consumer key. |
| `MPESA_CONSUMER_SECRET` | Daraja app consumer secret. |
| `MPESA_STK_CALLBACK_URL` | Public URL sent with STK pushes. |
| `MPESA_ENV` | `production` or `sandbox`. |
| `MPESA_VALIDATION_URL` | Public URL registered for C2B validation. |
| `MPESA_CONFIRMATION_URL` | Public URL registered for C2B confirmation. |
| `MPESA_WEBHOOK_TOKEN` | Secret compared with the `X-Webhook-Token` header. |
| `MPESA_ALLOWED_IPS` | Optional comma-separated IP allowlist for callbacks. |

The callback handlers call `mpesa.CallbackAuthorised` with the `X-Webhook-Token` header. It compares that header with `MPESA_WEBHOOK_TOKEN`. When `MPESA_ALLOWED_IPS` is set, the caller IP must also be in that list. If both are empty, every callback is rejected. The callback URL settings do not authenticate callbacks.

## Pool math

API default: `max_open=20`, `max_idle=8` per instance. One instance plus the migrator stays below Postgres `max_connections=100`, leaving headroom for psql and backups. If a second API instance is added, keep `max_open × instances + 20 < 100`, or use a managed pooler.

### Pooled versus direct database URLs

Neon gives each compute two URLs: a pooled host with `-pooler` in the name (PgBouncer transaction mode) and a direct host without it. Use them as follows:

| Consumer | URL | Why |
| --- | --- | --- |
| Go API (`DATABASE_URL`) | Pooled | Many short-lived client connections share the provider's small Postgres connection pool. |
| Migrations (`cmd/migrate`) | Direct (`DATABASE_URL_UNPOOLED`) | DDL and the session advisory lock need one server session. The migrator refuses a pooled URL. |
| Backups, restore, verify (`scripts/backup.sh`, `restore.sh`, `verify_backup.sh`) | Direct: `ADMIN_DATABASE_URL`, then `DATABASE_URL_UNPOOLED`, then `DATABASE_URL` | `pg_dump`/`pg_restore` send session-level `SET` statements, and a dump needs a role that bypasses RLS. The scripts refuse a pooled URL. |
| One-shot tools (`bootstrap`, `setpassword`, `rlscheck`, `devuser`) | Direct when `DATABASE_URL_UNPOOLED` is set | Keep admin sessions off the pooler. |
| `scripts/backup_compose.sh` | In-container direct connection | The bundled Postgres has no pooler. |

A transaction pooler does not support session-level `SET`. When `DATABASE_URL` is pooled, the API skips session-level guards, passes `application_name` as a start-up parameter, and applies `statement_timeout=30s` and `idle_in_transaction_session_timeout=600s` with transaction-local `set_config(..., true)`. RLS context already uses transaction-local `set_config`. The code does not use `LISTEN`/`NOTIFY`, SQL `PREPARE`, persistent temp tables or session advisory locks outside `cmd/migrate`.

## Postgres and Redis tuning

The production Compose file sets these values for an 8 GB / 4 vCPU host.
Override the memory values in `.env.prod` if the VPS is smaller or larger.

- `shared_buffers=1GB`, `effective_cache_size=4GB`, `work_mem=8MB`, `maintenance_work_mem=256MB`.
- `max_connections=100`, API pool `max_open=20`, `max_idle=8`.
- `log_min_duration_statement=500ms`; review slow queries weekly in `docker compose logs api` and Postgres logs.
- `wal_compression=on`, `checkpoint_completion_target=0.9`, `random_page_cost=1.1` (SSD).
- Redis: AOF enabled (`appendonly yes`), `maxmemory 256mb`, policy `noeviction` so sessions and rate-limit keys are not silently evicted.
- Every container logs through Docker `json-file` with `max-size=10m` and `max-file=5` (50 MB per service), so logs cannot fill the disk.
- `pg_stat_statements` is not loaded by default; add it only with a matching `CREATE EXTENSION` migration.
- Backups: nightly `scripts/backup_compose.sh` from cron (installed by `scripts/provision_production_server.sh`), `pg_dump -Fc`, checksum, optional age encryption, optional off-host copy (`BACKUP_S3`), 14-day retention. Test a restore monthly.
- The baseline requires PostgreSQL 18 (named `NOT NULL` constraints).

## Monitoring

- Uptime check on `https://<domain>/health` and `/health/ready`.
- Scrape `/metrics` privately with `Authorization: Bearer $METRICS_TOKEN` (Caddy blocks the public path).
- Alert on: readiness failing 2 min, 5xx rate >2% for 5 min, backup heartbeat missing 26 h, M-Pesa pending >15 min, outbox backlog >1000.
- Ship container logs to the host journal or a log shipper; keep 14 days.

## Disaster recovery

RTO 4 hours, RPO 24 hours. Restore drill: `scripts/verify_backup.sh` restores into a scratch database, checks ≥100 tables and ≥50 policies, then drops it. Record the date and duration in the ops log.

## Capacity triggers

- Add a read replica when reporting CPU stays above 60% or an export blocks interactive p95.
- Add PgBouncer before a second API instance.
- Move object storage (report cards, exports) off the VPS when exports exceed 10 GB.
