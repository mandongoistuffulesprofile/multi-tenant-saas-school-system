# Security policy

Termly handles learner records, guardian contact details and school fee
payments. We treat a data exposure or a cross-school leak as a critical
incident.

## Report a vulnerability

Do not open a public issue for a security problem. Email the maintainers at
the support address shown on `termly.co.ke` (or the repository owner listed on
GitHub) with:

- the affected route, screen or component;
- steps to reproduce, with a test account only;
- the impact you believe it has.

We aim to acknowledge a report within 2 working days and to fix confirmed
high-impact findings before any public disclosure. Please do not access,
change or download another school's data while testing. Use the demo tenant
or a tenant you own.

## What is in scope

- the Go API (`backend/`);
- the React SPA (`frontend/`);
- the production Compose stack, Caddyfile and deployment scripts (`infrastructure/`, `scripts/`);
- migrations and row-level security policies (`migrations/`).

## Security model

### Tenant isolation

- Every school is a tenant. Tenant-owned rows carry `tenant_id`.
- Row-level security is **enabled and forced** on every tenant table
  (`migrations/0009_force_rls.sql` and later hardening). The database owner is
  also subject to the policies.
- The API sets `app.current_tenant_id` and `app.current_user_id` with
  transaction-local `set_config(..., true)`, so a pooled connection cannot leak
  one request's tenant to the next.
- Handlers keep explicit `WHERE tenant_id = $n` predicates as a second layer.
- CI runs `cmd/rlscheck` and the tenant isolation tests through a
  non-superuser role, so a policy regression fails the build.

### Authentication and sessions

- Passwords are hashed with Argon2id and a unique salt.
- Access tokens are short-lived HS256 JWTs (15 minutes) with issuer and
  audience validation. Refresh tokens rotate and are stored hashed.
- The SPA uses HttpOnly cookies with CSRF double-submit protection on unsafe
  methods. Tokens are not written to `localStorage`.
- Login, recovery and OTP routes have Redis-backed rate limits and lockouts.
- Password recovery uses three hashed security questions or a one-time code
  issued by a platform admin after verification. Codes are single-use and
  expire after 30 minutes.

### Money and M-Pesa

- Amounts are exact decimals (`NUMERIC` in Postgres, `shopspring/decimal` in
  Go) and serialised as JSON strings, never floats.
- M-Pesa callbacks write to a durable inbox first. Allocation is idempotent on
  `(tenant_id, trans_id)` and runs in a worker.
- Callbacks fail closed unless `MPESA_WEBHOOK_TOKEN` and/or
  `MPESA_ALLOWED_IPS` is configured.

### Transport and edges

- Caddy terminates TLS with automatic certificates and sets HSTS,
  `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` and removes
  the `Server` header.
- Only Caddy publishes ports 80 and 443. PostgreSQL, Redis and the API stay on
  a private Docker network.
- `/metrics` returns 404 through Caddy and requires `METRICS_TOKEN` inside the
  network.
- The API image is distroless, non-root and contains no shell or package
  manager.

### Data at rest

- At-rest protection relies on the VPS disk encryption chosen when the host is
  created, plus encrypted off-host backups (`BACKUP_AGE_RECIPIENT`) and
  checksums. The application does not encrypt individual database columns.
- Backups are dumped nightly by `scripts/backup_compose.sh` on the VPS
  (cron, 14-day local retention), copied off-host when `BACKUP_S3` is set, and
  restored by `scripts/verify_backup.sh` in CI on every push.

### Supply chain and CI

- CI runs `go build`, `go vet`, the Go tests, `govulncheck`, `npm audit`,
  `golangci-lint`, a secret scan, frontend type check, unit tests, the bundle
  budget, a restore drill, the production Compose smoke test and a Trivy scan
  of the built API and web images.
- Dependabot proposes updates for Go modules, npm packages, GitHub Actions and
  Docker base images.
- Third-party GitHub Actions are pinned to commit SHAs.
- Never commit secrets. `.env`, `.env.prod`, keys and dumps are git-ignored;
  a secret accidentally pushed must be rotated, not just deleted.

## Known limitations (10-school single-VPS deployment)

- One VPS is a single point of failure. Recovery target: RPO 24 hours, RTO 4
  hours (see `docs/INFRA.md` and `docs/DR.md`).
- Point-in-time recovery (WAL archiving) is documented but not enabled by
  default.
- There is no third-party penetration test or formal certification (ISO 27001,
  SOC 2) yet.
- The application does not encrypt individual columns; rely on disk encryption
  and encrypted backups.
