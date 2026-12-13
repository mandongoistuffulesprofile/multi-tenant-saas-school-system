# Fresh-host deployment rehearsal

A deployment path that has only ever run on the machine that built it is a
guess. This checklist takes a **new, empty VPS** to a working HTTPS site, then
proves the edge behaves as the Caddyfile promises.

The scripts in this repository cover most steps. The checks in section 6 are
automated by `scripts/verify_deployment.sh`.

> Status: this rehearsal needs a real host, a real domain and public DNS. It
> cannot run in the development container (no Docker, no public DNS).

## 1. Before you start

- A VPS with Ubuntu 24.04 or Debian 12, 2 vCPU, 4 GB RAM, 40 GB disk.
- A DNS `A` record for the domain (for example `schools.example.com`) that
  points at the VPS IPv4 address. If you add an `AAAA` record, it must also
  point at the host, because Let's Encrypt and browsers try IPv6 first.
- Nothing else listening on TCP 80 or 443 on the host.
- The repository cloned on the host, or the ability to push an image tag.

TLS needs **both** port 80 and port 443 open. Caddy answers the ACME
HTTP-01 challenge on port 80 and then redirects every other request to HTTPS.
A closed port 80 is the most common cause of "certificate never issued".

## 2. Provision and deploy

```bash
git clone https://github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system.git
cd multi-tenant-saas-school-system

# Installs Docker, configures UFW (22/80/443 only), writes .env.prod with fresh
# secrets and runs the deploy. Run it as root.
sudo bash scripts/provision_production_server.sh schools.example.com
```

The manual path, if you already have Docker:

```bash
cd infrastructure/docker
cp .env.prod.example .env.prod
chmod 600 .env.prod
# Fill every required key (docs/RUNBOOK.md lists them):
#   DOMAIN, POSTGRES_PASSWORD, JWT_SIGNING_KEY, ENCRYPTION_KEY,
#   MPESA_WEBHOOK_TOKEN, METRICS_TOKEN, ADMIN_DATABASE_URL
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build

# First account on an empty database. Prints the password once.
docker compose -f docker-compose.prod.yml --env-file .env.prod run --rm bootstrap
```

Expected: `migrate` applies every file in `migrations/` once, then the API
starts and `/health/ready` returns 200.

## 3. Certificate and first page

```bash
docker compose -f docker-compose.prod.yml logs --tail=50 caddy
curl -sSI https://schools.example.com/health/ready
```

- Caddy logs `certificate obtained successfully` for the domain.
- The response is `HTTP/2 200` with `strict-transport-security`.
- `http://` the same path answers `308` with a `Location:` on `https://`.

Caddy keeps certificates in the `caddy_data` volume. Deleting that volume
forces a new issue and counts against the Let's Encrypt rate limit (5 failures
per host per hour, 50 certificates per registered domain per week). Do not
`docker compose down -v` on a live host.

## 4. Sign in and prove a tenant

1. Open `https://<domain>` and sign in with the bootstrap account.
2. **SaaS → Onboard tenant**: profile → calendar → structure → finance → seeds
   → hand-off.
3. Sign in as the new school administrator and open Learners, Finance and
   Assessment. Each page must load data for that school only.

## 5. Backup and restore on the host

```bash
DATABASE_URL=... ADMIN_DATABASE_URL=... BACKUP_DIR=/var/backups/skulapp \
  BACKUP_AGE_RECIPIENT=age1... BACKUP_PING_URL=https://hc-ping.com/<uuid> \
  BACKUP_S3=s3://bucket/skulapp AWS_ACCESS_KEY_ID=... \
  AWS_SECRET_ACCESS_KEY=... AWS_DEFAULT_REGION=auto AWS_ENDPOINT_URL=... \
  ./scripts/backup.sh

# The dump is now *.dump.age. Decrypt before the drill.
age --decrypt --identity key.txt --output /tmp/restore.dump /var/backups/skulapp/*.dump.age
./scripts/verify_backup.sh /tmp/restore.dump
```

- `BACKUP_AGE_RECIPIENT` keeps the dump encrypted at rest and in the bucket.
  Keep the private key off the host that runs the backup.
- `BACKUP_PING_URL` is a dead-man switch: a success pings the URL, a failure
  pings `<url>/fail`. An alert that never arrives is the signal.
- `verify_backup.sh` restores into a scratch database and checks the table,
  migration and policy counts.

## 6. Edge checks

```bash
./scripts/verify_deployment.sh schools.example.com
```

It checks, over the public internet:

| Check | Expected |
| --- | --- |
| `GET /health/ready` | 200 |
| `http://` any path | 301/307/308 to `https://` |
| `GET /metrics` | 404 at the edge |
| `Strict-Transport-Security` | `max-age=31536000` |
| `X-Frame-Options` | `DENY` |
| TLS certificate | verifies, more than 14 days left |
| `GET /api/v1/sync/conflicts` | 401 or 403 |
| `POST /webhooks/mpesa/c2b` with no token | 401 or 403 |
| TCP 5432 / 6379 | closed from the internet |

## 7. Record the result

Copy this table into the release notes and fill it in during the rehearsal.

| Step | Result | Notes |
| --- | --- | --- |
| Fresh host, no Docker | | |
| `provision_production_server.sh` | | |
| Migrations applied once | | |
| `/health/ready` 200 | | |
| Caddy certificate issued | | |
| HTTP → HTTPS redirect | | |
| Bootstrap login | | |
| Tenant onboarding completes | | |
| Encrypted backup written | | |
| Restore drill passes | | |
| `verify_deployment.sh` all pass | | |

## 8. Known limits of this rehearsal

- It needs public DNS and port 80. A host behind a CDN must be configured for
  end-to-end TLS, and this checklist does not cover that setup.
- It does not test an external managed PostgreSQL or Redis; set `DATABASE_URL`
  and `REDIS_URL` and repeat section 2 to cover that case.
- The frontend is served by the `web` nginx image. A stale `frontend/dist` is
  impossible in Compose because the image builds from source, but the browser
  may hold `index.html`; the Caddyfile sends `no-cache` for it.
