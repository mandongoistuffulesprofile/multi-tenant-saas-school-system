# Deploy notes — finance, kitchen and in-kind changes (December 2026)

This note covers the commits on `main` from `7e6cee3` (React 19 upgrade) through
`366f5b3` (receipt reversal and prepayment columns).

## 1. Before you deploy

1. Confirm the release commit is green in GitHub Actions CI.
2. Take a database backup with `scripts/backup.sh`. Use `DATABASE_URL_UNPOOLED`
   and `ADMIN_DATABASE_URL` (direct, not pooled). Migrations are forward-only.
3. Ensure `infrastructure/docker/.env.prod` exists with the production secrets.
   These commits add no new required environment variables.
4. Run the migrations against staging first. The local build environment has no
   PostgreSQL, so these SQL files have not yet run against a real database:
   - `migrations/0087_finance_allocation_ledger.sql`
   - `migrations/0088_staff_compensation_profiles.sql`
   `0087` validates existing rows with new constraints on `invoice_lines`,
   `payment_allocations`, `credits` and `fee_categories`. A failed validation
   stops the migration and rolls back that file. Check existing data before you
   run it on production.
5. Optional dry run (from the repository root on a machine with the backend
   toolchain):
   ```bash
   cd backend
   go run ./cmd/migrate -dir ../migrations -dry-run
   ```

## 2. Deploy

### GitHub Actions (normal path)

1. Merge `main` with all checks green.
2. Open **Actions → Deploy → Run workflow**.
3. Choose `staging` first. The workflow builds the images on the host, runs the
   `migrate` service, starts the stack and checks `/health/ready`.
4. Smoke-test staging, then run the workflow with `production`. The production
   environment approval rule is the manual gate. A `v*` tag also deploys to
   production after the same CI gate.

`scripts/deploy.sh` runs these steps on the host:

```text
docker compose -f infrastructure/docker/docker-compose.prod.yml --env-file ... build --pull
docker compose ... run --rm migrate
docker compose ... up -d --remove-orphans
curl https://<DOMAIN>/health/ready
```

The migrate service runs `cmd/migrate -dir /migrations` and applies `0087` and
`0088` after `0086`. The previous image tag is saved to
`infrastructure/docker/.deployed_version.prev` for rollback.

### Manual path on the host

```bash
git fetch origin main
git checkout main
git pull --ff-only origin main
APP_VERSION=sha-<12-char-sha> DOMAIN=<your-domain> ./scripts/deploy.sh
```

## 3. After deploy — checks

1. `GET /health/ready` returns 200 and reports `migrations_applied`.
2. Migration table contains `0087_finance_allocation_ledger.sql` and
   `0088_staff_compensation_profiles.sql`:
   ```sql
   SELECT filename FROM schema_migrations ORDER BY filename DESC LIMIT 5;
   ```
3. API logs show the workers started:
   - `usage snapshot written`
   - allocation worker and reconciliation worker run inside the API process
     (interval 15 seconds and 24 hours).
4. Check these screens with a finance user:
   - **Payments**: completed receipt shows **Reverse**; reversal asks for a
     reason and restores the invoice lines.
   - **Credits**: shows Applied, Unapplied and Status columns.
   - **Value Ledger**: shows money and activity charts.
   - **In-Kind Intake** and **Kitchen Requisitions**: load lists and details.
   - **Reconciliation**: shows allocation findings when present.
5. Check one in-kind intake and one holding-tank match on staging before
   production use.

## 4. Rollback

- Code rollback: `./scripts/rollback.sh` uses the previous image already on the
  host. `scripts/deploy.sh` also rolls back automatically when the health gate
  fails.
- Database rollback: migrations are forward-only. If `0087` or `0088` causes a
  problem, restore the verified backup taken before deploy. Do not edit applied
  migration files; checksums are recorded in `schema_migrations`.

## 5. Manual actions that remain outside this repository

- Close or dismiss the open Dependabot React PR after CI confirms the React 19
  upgrade on `main`.
- Change the temporary production admin password used during earlier testing.
- Remove any temporary credentials, tokens or local env files from shared
  machines. Do not commit `.env.prod`, `.env.render`, `.kilo/` or
  `DEPLOY_ENV_TEMPLATE.txt`.
- Run the migrations and smoke tests on staging/a real PostgreSQL instance.
- Review and close stale feature branches that are already merged or replaced.
- Confirm branch protection and required checks on `main` still match the CI
  workflow.
