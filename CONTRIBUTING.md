# Contributing

## Ground rules

- One change per commit, with a test or check that proves it.
- Never weaken a test to make a build pass.
- Never commit secrets, `.env` files, dumps, or generated passwords.
- Keep the public brand as **Termly**. Old names in internal identifiers stay
  until a planned migration changes them.

## Local setup

```bash
./install_all.sh      # toolchains, modules, migrations and demo seed
./launch_all.sh       # API on :8080, SPA on :5173
```

The workspace has one `package-lock.json` at the root. Install with `npm ci`
from the root, never inside `frontend/`.

## Checks before a pull request

Backend (from `backend/`):

```bash
go build ./...
go vet ./...
go test ./...
```

Frontend (from the repository root unless noted):

```bash
node scripts/ui-screenshots/check-routes.mjs
node scripts/check-api-contract.mjs
cd frontend && npm run build && npm run budget && npx tsc --noEmit && npm test
```

Run `govulncheck ./...` in `backend/` and `npm audit` at the root when you
change dependencies.

## Code style

- Go: gofmt, small functions, wrap errors with `%w`, log with `log/slog` using
  structured attributes (no `log.Printf` in new runtime code).
- TypeScript: strict types, no `any` in new code, handle errors as `unknown`.
- SQL: new schema changes are new numbered files in `migrations/`. Never edit
  an applied migration. Tenant tables must enable and force RLS.
- Money: exact decimals only. Never use floats for amounts.

## Database changes

1. Add `migrations/NNNN_description.sql`.
2. Run `go run ./cmd/migrate -dir ../migrations` twice to prove idempotency.
3. Add or update tests for the new behaviour, including RLS where relevant.
4. If a tenant table is added, add the RLS policies and confirm
   `go run ./cmd/rlscheck` passes.

## Commit messages

Use an imperative subject. The body explains the verified behaviour, not just
the files changed. Push to a branch and open a pull request; `main` runs the
full CI pipeline.
