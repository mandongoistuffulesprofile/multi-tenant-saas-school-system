# CI triage — run 48258904918

Run: <https://github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/actions/runs/48258904918>
Workflow: `CI` (`.github/workflows/ci.yml`) · run #328 · commit `5aaa02d` ("Put the unused table and confirm features to work")
Result: **failed** — 8 jobs, 7 failed, 1 passed (`notify`).

This file records what broke, which causes are already gone, and what still has to
be fixed before `main` can be green.

## 1. Jobs that failed at `actions/setup-go`

| Job | First failing step |
| --- | --- |
| `backend` | `actions/setup-go` (step 4) |
| `migrations` | `actions/setup-go` (step 4) |
| `restore-drill` | `actions/setup-go` (step 4) |
| `screenshot-smoke` | `actions/setup-go` (step 4) |

Cause: all four use

```yaml
with:
  go-version-file: backend/go.mod
  cache-dependency-path: backend/go.sum
```

At `5aaa02d`, `backend/` held only `.env.example`. There was no `go.mod` and no
`go.sum`, because the Go tree had been deleted in `c433615`. `setup-go` cannot
read a version file that does not exist, so it fails in one second and every
later step is skipped.

Status: **fixed** by `0f10d43` ("Restore the Go API deleted in c433615").
`backend/go.mod` (`go 1.26.10`) and `backend/go.sum` are back on `main`.

## 2. Jobs that failed building images

| Job | First failing step |
| --- | --- |
| `prod-compose` | "Build, migrate and health-check the production Compose stack" |
| `image-scan` | "Build the API image" |

Cause: both build `backend/Dockerfile` (through `docker-compose.prod.yml` and
directly). That file was deleted in `c433615` too, so `docker build` had no
build file and `compose` had no image to start.

Status: **fixed by the same restore** (`backend/Dockerfile`,
`infrastructure/docker/Dockerfile.backend` are back). Not re-run here: this
machine has no Docker, so the two jobs are unverified until Actions runs again.

## 3. `frontend` job

Failed at step 4, "Screenshot manifest matches App.tsx":

```
App.tsx declares 90 path(s); manifest describes 89 (74 captured, 15 skipped).
  - App.tsx route not in the manifest: /teacher/profile
```

`App.tsx` renders `<Route path="/teacher/profile" element={page(ProfilePage)} />`
inside `TeacherLayout`, but `scripts/ui-screenshots/routes.mjs` never listed it.

Status: **fixed**. The manifest now skips it with a reason — it is the same
`ProfilePage` as `/profile`, which is already captured as
`52-admin-profile.png`. `node scripts/ui-screenshots/check-routes.mjs` passes:
90 declared, 90 described (74 captured, 16 skipped).

The next step in that job fails today: see section 4.

## 4. Still blocking: `check-api-contract.mjs`

`node scripts/check-api-contract.mjs` exits 1 on `main`:

```
12 unmatched of 215 distinct calls, against 308 registered routes.
```

The SPA calls these paths, and `backend/cmd/api/server.go` does not register
them:

| SPA call | Where | What the API has |
| --- | --- | --- |
| `GET /school/customizations` | `frontend/src/lib/customizations.ts` | nothing (`customization` handler only serves `/curriculum/tenant-areas` and `/transport/zones`) |
| `PUT /school/customizations` | `frontend/src/lib/customizations.ts` | nothing |
| `PATCH /calendar/years/:id/current` | `AcademicCalendarPage.tsx` | `GET`/`POST /calendar/years` only |
| `PATCH /calendar/terms/:id/current` | `AcademicCalendarPage.tsx` | `GET`/`POST /calendar/terms` only |
| `PATCH /school/integrations/channels/:id` | `IntegrationsPage.tsx` | `GET`/`POST /school/integrations/channels` only |
| `DELETE /school/integrations/channels/:id` | `IntegrationsPage.tsx` | `GET`/`POST` only |
| `PATCH /compliance/retention-policies/:id` | `RetentionPoliciesPage.tsx` | `GET`/`POST /compliance/retention-policies` (POST upserts) |
| `POST /curriculum/versions` | `saas/CurriculumConfiguratorPage.tsx` | `POST /platform/curriculum/versions` (missing `/platform`) |
| `PATCH /platform/curriculum/versions/:id` | `saas/CurriculumConfiguratorPage.tsx` | `POST /platform/curriculum/versions/:version_id/publish` only |
| `POST /platform/integrations/ping` | `saas/OperationsCentrePage.tsx` | `GET /platform/integrations` only |
| `PATCH /platform/subscriptions/:id` | `saas/SubscriptionsPage.tsx` | `POST /platform/subscriptions` (upsert) |
| `POST /platform/tenants/:id/setup/clone-from` | `saas/TenantSetupPage.tsx` | `GET/PATCH/POST /platform/tenants/:id/setup/*` steps, no `clone-from` |

This is the mock-era gap: `server/mockApi.ts` answered these paths, so the SPA
worked in the demo and nobody noticed the real API lacks them. Two are clear
path bugs (`/curriculum/versions` should be `/platform/curriculum/versions`); the
rest need either an endpoint or a page change.

Do **not** add these to `ALLOWED_DYNAMIC` in `scripts/check-api-contract.mjs`.
That list exists for paths the checker cannot read at all, not for routes that
are genuinely missing; adding them would hide 404s in production.

## 5. How to reproduce locally

```bash
node scripts/ui-screenshots/check-routes.mjs      # passes now
node scripts/check-api-contract.mjs               # fails: 12 mismatches
node --import tsx/esm --test server/*.test.ts     # proxy tests, 4 pass
npm ci --dry-run --no-audit --no-fund             # root lockfile in sync
```

The Go jobs need Go 1.26+ and the Postgres/Redis services the workflow declares:

```bash
cd backend && go build ./... && go vet ./... && go test ./... -count=1
```

`prod-compose` and `image-scan` need Docker and were not run here.

## 6. Order to fix

1. Land section 4 (endpoints or SPA paths) — it is the only remaining
   `frontend` failure.
2. Re-run Actions and confirm `backend`, `migrations`, `restore-drill`,
   `screenshot-smoke` now get past `setup-go`.
3. Check `prod-compose` and `image-scan`, which have not been exercised since the
   Go tree came back.
