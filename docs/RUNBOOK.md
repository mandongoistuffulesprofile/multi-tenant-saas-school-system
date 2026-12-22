# Operations runbook

## Quick reference

| Item | Command / location |
| --- | --- |
| Liveness | `GET /health` (no dependencies) |
| Readiness | `GET /health/ready` (Postgres + Redis) |
| Metrics | `GET /metrics` (Bearer `METRICS_TOKEN`; blocked at Caddy) |
| API logs | `docker compose -f infrastructure/docker/docker-compose.prod.yml logs -f api` |
| Caddy logs | `... logs -f caddy` |
| Migrations | `docker compose ... run --rm migrate` |
| Deploy | `APP_VERSION=<tag> DOMAIN=<domain> ./scripts/deploy.sh` |
| Backup | `DATABASE_URL=... ./scripts/backup.sh` |
| Restore drill | `./scripts/verify_backup.sh <dump>` |

Never paste `DATABASE_URL`, JWT keys or M-Pesa secrets into tickets or chat. Logs include request IDs and tenant IDs, not tokens.

## Deploy and rollback

1. `git fetch && git checkout <tag>`.
2. `APP_VERSION=<tag> DOMAIN=<domain> ./scripts/deploy.sh`.
3. The script builds, runs migrations, starts containers and polls `https://<domain>/health/ready`.
4. On failure it prints the last 100 API log lines and restarts the previous `APP_VERSION` recorded in `infrastructure/docker/.deployed_version`.
5. If rollback is impossible, keep the old containers running and fix forward; do not delete the database volume.

Migrations are forward-only. Take a backup before any deploy that adds a migration.

## What the Deploy workflow needs

Set these in GitHub: **Settings → Secrets and variables → Actions**. Use the `STAGING_` names for the staging environment and the `PRODUCTION_` names for production.

Secrets:

| Secret | Value |
| --- | --- |
| `STAGING_SSH_HOST` | IP address or DNS name of the host |
| `STAGING_SSH_USER` | User that owns the checkout on the host; must run `docker` |
| `STAGING_SSH_KEY` | Full private key, including the `BEGIN`/`END` lines, no passphrase |
| `STAGING_DEPLOY_PATH` | Absolute path to the repository on the host |
| `SLACK_WEBHOOK_URL` | Optional. The `notify` job skips itself when empty |

Variables:

| Variable | Value |
| --- | --- |
| `STAGING_DOMAIN` | Host name only, e.g. `staging.schools.example.com`. No scheme. |

The workflow also needs two things that are not secrets in this list:

- A green CI run for the commit. The `gate` job reads the CI result from Actions and fails the whole run when there is none.
- A reviewer on the `production` environment (Settings → Environments), for a manual production deploy.

On the host, `infrastructure/docker/.env.prod` must exist with mode `0600`. The production checklist expects these keys:

| Key in `.env.prod` | Notes |
| --- | --- |
| `DATABASE_URL` | API database URL. Use an external URL or the bundled Postgres URL. |
| `DATABASE_URL_UNPOOLED` | Optional direct URL for migrations, backups and one-shot tools when `DATABASE_URL` uses a pooler. |
| `ADMIN_DATABASE_URL` | Superuser or BYPASSRLS URL. Required for dumps and role provisioning. |
| `REDIS_URL` | API Redis URL. Use an external URL or `redis://redis:6379/0`. |
| `BACKUP_S3` | S3 or R2 prefix for off-host dumps, e.g. `s3://bucket/skulapp`. |
| `AWS_ACCESS_KEY_ID` | Access key for the backup bucket. |
| `AWS_SECRET_ACCESS_KEY` | Secret key for the backup bucket. |
| `AWS_DEFAULT_REGION` | `auto` for Cloudflare R2, or the bucket region. |
| `AWS_ENDPOINT_URL` | S3-compatible endpoint, such as R2. Leave blank for AWS S3. |
| `POSTGRES_PASSWORD` | Password for the bundled Postgres. It is still required to start that container, but the API does not use it when `DATABASE_URL` is external. |
| `JWT_SIGNING_KEY` | See "Rotate JWT signing key" |
| `METRICS_TOKEN` | Bearer token for `/metrics` |
| `MPESA_SHORTCODE` | Paybill or till number used for STK pushes. |
| `MPESA_PASSKEY` | Daraja passkey for the shortcode. |
| `MPESA_CONSUMER_KEY` | Daraja app consumer key. |
| `MPESA_CONSUMER_SECRET` | Daraja app consumer secret. |
| `MPESA_STK_CALLBACK_URL` | Public URL for STK callbacks. |
| `MPESA_ENV` | `production` or `sandbox`. The production Compose file defaults to `production`. |
| `MPESA_VALIDATION_URL` | Public URL for C2B validation. |
| `MPESA_CONFIRMATION_URL` | Public URL for C2B confirmation. |
| `MPESA_WEBHOOK_TOKEN` | Shared secret compared with `X-Webhook-Token`. Set this or `MPESA_ALLOWED_IPS`. |
| `MPESA_ALLOWED_IPS` | Optional comma-separated IP allowlist for callbacks. |
| `DOMAIN` | The platform address, e.g. `app.termly.co.ke`. The workflow passes the value from `STAGING_DOMAIN` / `PRODUCTION_DOMAIN`, so keep it equal there. |
| `PLATFORM_DOMAIN` | Domain school subdomains hang off, e.g. `termly.co.ke`. Required: Compose builds it into the SPA. |
| `COMPLEMENT_HOSTS` | Optional space- or comma-separated school hosts Caddy serves with TLS, e.g. `mandongoi.termly.co.ke kitui-central.termly.co.ke`. Leave blank to serve only `DOMAIN`. |

The callback handlers use `X-Webhook-Token` and compare it with `MPESA_WEBHOOK_TOKEN`. If `MPESA_ALLOWED_IPS` is set, the caller IP must also be in that list. If both are empty, callbacks fail closed. The callback URL settings do not authenticate callbacks. `MPESA_STK_CALLBACK_URL` is sent with STK pushes, and `MPESA_VALIDATION_URL` / `MPESA_CONFIRMATION_URL` are registered for C2B.

Compose refuses to start when `DATABASE_URL`, `REDIS_URL`, `JWT_SIGNING_KEY`, `METRICS_TOKEN`, `DOMAIN`, or one of `MPESA_WEBHOOK_TOKEN` / `MPESA_ALLOWED_IPS` is missing.

Start from `infrastructure/docker/.env.prod.example`.

The Compose file still starts the bundled Postgres and Redis containers. When you set external `DATABASE_URL` or `REDIS_URL`, the API, migrator, and bootstrap job use the external URL and do not use those local containers.

**The workflow does not update the checkout on the host.** The SSH action only runs `cd <path> && ./scripts/deploy.sh`.
`deploy.sh` builds the files that are already there. Put the host on the commit you want to ship first:

```bash
git -C <path> fetch origin && git -C <path> checkout <sha>
```

Otherwise the run reports the new `APP_VERSION` while it builds the old code.

## Serve school subdomains on termly.co.ke (COMPLEMENT_HOSTS)

Each school is served from `<subdomain>.termly.co.ke`, for example
`mandongoi.termly.co.ke`. The production stack uses one Caddy certificate per
school host, listed in `COMPLEMENT_HOSTS`. Stock Caddy cannot issue a wildcard
certificate without a DNS provider module, so this list is the supported path.
(Custom DNS-01 wildcard TLS is described in `docs/INFRA.md`.)

On the host, from the repository root:

1. Confirm `.env.prod` sets the platform address and domain:

```bash
grep -E '^(DOMAIN|PLATFORM_DOMAIN|COMPLEMENT_HOSTS)=' infrastructure/docker/.env.prod
```

Expected values for production:

```
DOMAIN=app.termly.co.ke
PLATFORM_DOMAIN=termly.co.ke
COMPLEMENT_HOSTS=mandongoi.termly.co.ke kitui-central.termly.co.ke
```

`PLATFORM_DOMAIN` is compiled into the SPA. If you change it, rebuild the
`web` image (`./scripts/deploy.sh` does this), not just restart.

2. Add each new school host to `COMPLEMENT_HOSTS` in
`infrastructure/docker/.env.prod`. Keep it on one line, space- or
comma-separated. For example, to serve two schools:

```
COMPLEMENT_HOSTS=mandongoi.termly.co.ke kitui-central.termly.co.ke
```

3. Confirm DNS resolves each school host to this server. A wildcard `A`
record `*` at `termly.co.ke` covers every school, including future ones:

```bash
for h in app.termly.co.ke mandongoi.termly.co.ke kitui-central.termly.co.ke; do
  printf '%s ' "$h"; dig +short A "$h" | head -1
done
```

If there is no wildcard record, add an `A` record for the school host that
points at the same server address. Do this before the Caddy reload so the
certificate challenge can succeed.

4. Recreate Caddy so it reads the new list. Keep the rest of the stack running:

```bash
docker compose -f infrastructure/docker/docker-compose.prod.yml \
  --env-file infrastructure/docker/.env.prod \
  up -d --force-recreate caddy
```

Caddy obtains a separate certificate for each new host over HTTP-01 the first
time that host is requested. Ports 80 and 443 must be open from the internet.

5. Check the Caddy log for each new host:

```bash
docker compose -f infrastructure/docker/docker-compose.prod.yml \
  --env-file infrastructure/docker/.env.prod logs --tail=100 caddy
```

Look for `certificate obtained successfully` for each host.

6. Verify TLS and the app on every host:

```bash
for h in app.termly.co.ke mandongoi.termly.co.ke kitui-central.termly.co.ke; do
  printf '%s ' "$h"
  curl -sS -o /dev/null -w '%{http_code} %{ssl_verify_result}\n' "https://$h/health"
done
```

Each line must show `200 0` (`ssl_verify_result` is 0 when TLS verifies).
Open `https://<subdomain>.termly.co.ke/sign-in` and check that the school code
is filled in on the sign-in screen.

The API accepts browser origins from `https://<DOMAIN>` and
`https://*.<PLATFORM_DOMAIN>` (configured in `docker-compose.prod.yml`), so no
API change is needed per school.

If a certificate fails:

- Confirm DNS for the host points to this server (`dig +short <host>`).
- Confirm ports 80 and 443 are open to the internet; ACME needs them.
- Read the Caddy log for the ACME error and fix the cause (usually a wrong or missing DNS record).
- If a host must be dropped, remove it from `COMPLEMENT_HOSTS` and repeat the reload step. Caddy stops serving that host.
- Caddy keeps issued certificates in the `caddy_data` volume. Do not delete that volume unless you want to force re-issuance.

## Database down

Symptoms: `/health/ready` returns 503 with `"dependency":"database"`; API logs show `pq:` errors.

1. `docker compose ... ps postgres`; check `pg_isready`.
2. `docker compose ... logs --tail=200 postgres`.
3. Disk full is the most common cause on a single VPS: `df -h`, `docker system df`.
4. Restart only after the disk has space: `docker compose ... restart postgres api`.
5. If the volume is corrupt, restore the latest dump (below) and accept RPO.

## Redis down

Symptoms: readiness 503 `"dependency":"redis"`; login and rate-limited routes fail closed.

1. `docker compose ... logs --tail=100 redis`.
2. `docker compose ... restart redis api`.
3. Redis holds rate-limit counters and short-lived OTP state only; it is safe to lose. Refresh tokens and outbox state are in Postgres.

## M-Pesa callback failing

1. Check `mpesa_inbox` (the durable inbox written by `backend/internal/finance/mpesa_handler.go`) for rows with `status` `PENDING`, `UNMATCHED`, `MANUAL_REVIEW`, `FAILED` or `PROCESSED`, plus `error_message` and `raw_payload`.
2. A callback is acknowledged only after the `mpesa_inbox` insert commits. If Safaricom shows a non-2xx, the payment was not persisted; replay the callback.
3. Verify the shortcode is active in `school_payment_channels` and unique.
4. Check that `X-Webhook-Token` matches `MPESA_WEBHOOK_TOKEN`, or that the caller IP is in `MPESA_ALLOWED_IPS`. The API refuses to boot when both are empty.
5. The allocator worker runs every 15 s with `FOR UPDATE SKIP LOCKED`. Restarting the API is safe; idempotency is `(tenant_id, trans_id)`.
6. For a stuck row, inspect it manually and set `status='PENDING'` only after fixing the cause.

## Unmatched payments

`mpesa_inbox` rows that cannot be auto-matched by `bill_ref_number` are moved to `UNMATCHED` via the opt-in unmatched-payments flow in `backend/internal/finance/mpesa_unmatched.go` (`EnableMpesaUnmatched()`). Bursars resolve them with the guarded endpoint and the payment is posted from the stored raw payload.

This flow is intentionally unfinished and opt-in: it does not yet implement sibling split, amount-ceiling checks, receipt-sequence selection, or full audit commentary. Do not turn it on in production until that work is complete.

## Outbox backlog

```sql
SELECT status, count(*) FROM outbox GROUP BY status;
SELECT event_type, count(*) FROM outbox WHERE status='PENDING' GROUP BY 1;
```

The drainer logs `outbox_drained` and retries with exponential backoff. Rows become `FAILED` after 8 attempts; inspect `last_error`, fix the consumer, then set them back to `PENDING` with `next_attempt_at = now()`.

## Rotate JWT signing key

Rotating the key logs every user out. Set the new `JWT_SIGNING_KEY` in `.env.prod`, then `docker compose ... up -d api`. Refresh tokens signed with the old key stop working; users sign in again. This is expected.

## Encryption key

At-rest protection comes from the host disk (enable disk encryption when the VPS is created) and from encrypted off-host backups (`BACKUP_AGE_RECIPIENT`). The API does not encrypt individual columns, so an old `ENCRYPTION_KEY` entry in `.env.prod` is unused and can be removed. TLS protects data in transit.

## Rotate the database password

1. Create the new role password in Postgres: `ALTER USER skulapp_app WITH PASSWORD '<new>';`.
2. The API reads `DATABASE_URL`, not `POSTGRES_PASSWORD`. Update `DATABASE_URL` and, when set, `DATABASE_URL_UNPOOLED` in the host `.env.prod` and in the GitHub secrets. For the bundled database, update `POSTGRES_PASSWORD` too.
3. Restart the API: `docker compose ... up -d api`. The migrate job reads the same URLs.
4. Verify `/health/ready` returns 200 and one login works.
5. Drop the old password from any password manager or ticket.

## Rotate the M-Pesa webhook token

1. Set the new `MPESA_WEBHOOK_TOKEN` in `.env.prod`. This is the value the handlers compare with `X-Webhook-Token`.
2. Restart the API.
3. Update the token configured at Safaricom to match, or callbacks fail with 401. If callbacks use only `MPESA_ALLOWED_IPS`, token rotation does not affect them.
4. Watch `mpesa_inbox` for `PENDING` rows; a mismatch shows up as 401 in the Caddy log.

## Rotate a GitHub deploy key

1. Create a new key in GitHub: Settings → Deploy keys.
2. Replace `STAGING_SSH_KEY` (or production) with the new private key.
3. Remove the old key from GitHub after the next successful deploy.

## Backup and restore

### Scheduled backup on the VPS

`scripts/provision_production_server.sh` installs `/etc/cron.d/skulapp-backup`,
which runs `scripts/backup_compose.sh` every night at 02:15 server time and
logs to `/var/log/skulapp-backup.log` (rotated weekly). The script reads
`infrastructure/docker/.env.prod`, streams `pg_dump -Fc` out of the running
postgres container (no database port is published), writes a SHA-256 file,
optionally encrypts with `age`, optionally uploads to `BACKUP_S3`, and removes
local dumps older than 14 days.

Run it by hand after the first deploy and before any migration:

```bash
sudo BACKUP_DIR=/var/backups/skulapp ./scripts/backup_compose.sh
ls -la /var/backups/skulapp
sha256sum -c /var/backups/skulapp/*.sha256
```

Set `BACKUP_S3`, `BACKUP_AGE_RECIPIENT` and `BACKUP_PING_URL` in `.env.prod` to
enable off-host copies, encryption and the dead-man switch.

### Manual backup against any database

```bash
DATABASE_URL=... ADMIN_DATABASE_URL=... BACKUP_DIR=/var/backups/skulapp \
  BACKUP_AGE_RECIPIENT=age1... BACKUP_PING_URL=https://hc-ping.com/<uuid> \
  BACKUP_S3=s3://bucket/skulapp AWS_ACCESS_KEY_ID=... \
  AWS_SECRET_ACCESS_KEY=... AWS_DEFAULT_REGION=auto AWS_ENDPOINT_URL=... \
  ./scripts/backup.sh
./scripts/verify_backup.sh /var/backups/skulapp/<file>.dump
CONFIRM_RESTORE=yes DATABASE_URL=... ./scripts/restore.sh <file>.dump
```

- `BACKUP_AGE_RECIPIENT` (an `age` public key) encrypts the dump before it is
  written to disk or uploaded. Keep the private key off this host. Decrypt
  before a drill or restore:
  `age --decrypt --identity key.txt --output restore.dump <file>.dump.age`.
- `BACKUP_PING_URL` is a dead-man switch. A successful run pings the URL; a
  failed run pings `<url>/fail`. An expected ping that never arrives is the
  page, so a broken backup cannot go unnoticed.
- The fresh-host rehearsal and its edge checks are in
  [DEPLOY_REHEARSAL.md](DEPLOY_REHEARSAL.md); run
  `./scripts/verify_deployment.sh <domain>` after every deploy.

Stop the API before a destructive restore. Restore is `pg_restore --clean --if-exists --single-transaction`; a checksum file is verified first. After restore, run `/health/ready`, log in to the demo tenant (if present) and check one learner/invoice.

## RLS and ownership

The application role owns tables in the development stack, but `migrations/0009_force_rls.sql` turns on `FORCE ROW LEVEL SECURITY`, so the owner is subject to the tenant policies too. Isolation still uses explicit `WHERE tenant_id = $n` filters and request-scoped transactions (`db.WithTenant`, `TenantTxMiddleware`) as defence in depth. A session with no `app.current_tenant_id` sees zero tenant rows. Backups must run through `ADMIN_DATABASE_URL` as a superuser or a role with `BYPASSRLS`; the owner cannot `pg_dump` a FORCE-RLS database.

## Logs and correlation

Every response carries `X-Request-ID`. Request logs are JSON with `request_id`, `tenant_id`, route, status and latency. Search by request ID first; if absent, search by tenant and time window.
