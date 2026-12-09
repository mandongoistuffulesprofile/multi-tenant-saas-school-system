# CI triage — CI workflow on `main`

Two runs matter here.

- Run 48258904918 (#328, commit `5aaa02d`, the old `main`): **7 of 8 jobs failed**.
- Run 48405444639 (#332, commit `9d9fc32`, after the Go tree came back): **7 of 9 green**,
  `frontend` and `screenshot-smoke` still red.

<https://github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/actions/runs/48258904918>

## 1. The old failure: `backend/go.mod` did not exist

`backend`, `migrations`, `restore-drill` and `screenshot-smoke` all use

```yaml
- uses: actions/setup-go@40f1582b2485089dde7abd97c1529aa768e1baff # v5
  with:
    go-version-file: backend/go.mod
    cache-dependency-path: backend/go.sum
```

At `5aaa02d`, `backend/` held only `.env.example`: the Go tree had been deleted in
`c433615`. `setup-go` cannot read a missing version file, so each job failed in
about a second and every later step was skipped.

**Fixed** by `0f10d43` ("Restore the Go API deleted in c433615"). On `9d9fc32`
these four jobs pass, migrations included.

## 2. The old failure: no `backend/Dockerfile`

`prod-compose` and `image-scan` build images from `backend/`. That Dockerfile
was deleted in the same commit, so both failed before any test ran.

**Fixed** by the same restore. On `9d9fc32` both jobs pass: the stack builds,
migrates, health-checks and tears down, and both images scan clean.

## 3. `frontend` job

Failing step on `5aaa02d` and on `9d9fc32`: **"Screenshot manifest matches
App.tsx"**.

```
App.tsx declares 90 path(s); manifest describes 89 (74 captured, 15 skipped).
  - App.tsx route not in the manifest: /teacher/profile
```

`App.tsx` renders `<Route path="/teacher/profile" element={page(ProfilePage)} />`
inside `TeacherLayout`, and `scripts/ui-screenshots/routes.mjs` never listed it.

**Fixed in `39ec99b`.** The manifest skips it with a reason: it is the same
`ProfilePage` as `/profile`, already captured as `52-admin-profile.png`.
`node scripts/ui-screenshots/check-routes.mjs` now passes (90 declared, 90
described, 74 captured, 16 skipped).

That exposes the next failure in the same job, section 4.

## 4. Still blocking: `check-api-contract.mjs`

`node scripts/check-api-contract.mjs` exits 1 on `main`:

```
12 unmatched of 215 distinct calls, against 308 registered routes.
```

| SPA call | Where | What the API has |
| --- | --- | --- |
| `GET /school/customizations` | `frontend/src/lib/customizations.ts` | nothing (`customization` handler only serves `/curriculum/tenant-areas`, `/transport/zones`) |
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

This is the mock-era gap. `server/mockApi.ts` answered all of these, so the SPA
worked in the demo and nobody noticed the Go API does not have them. Two are
plain path bugs (`/curriculum/versions` should be `/platform/curriculum/versions`);
the other ten need an endpoint or a page change.

Do **not** add these to `ALLOWED_DYNAMIC` in `scripts/check-api-contract.mjs`.
That list is for paths the checker cannot read, not for routes that are
genuinely missing; allowlisting them would hide 404s in production.

## 5. Still blocking: `screenshot-smoke`

Failing step: "Seed a tenant, serve, and capture critical routes"
(`scripts/ci/screenshot-smoke.sh`). Go, Node, frontend build and puppeteer-core
steps all pass; the run dies inside the script, where it seeds a tenant, starts
the API and the preview server, logs in through the proxy, then drives Chrome.

The script's own log and screenshots are uploaded as the `screenshot-smoke-run`
artifact on the run. Fetch that artifact for the exact line; downloading it needs
a token because artifacts are not public. Candidates, in order the script hits
them:

1. `fail "login through the preview proxy returned HTTP ..."` (line 154) — the
   proxy path that `server/proxy.test.ts` now covers must reach the seeded API;
2. `fail "login returned 200 but set no access_token cookie"` (line 160);
3. a capture failure in `scripts/ui-screenshots/capture.mjs`.

This was not reproducible locally: the harness needs Google Chrome, and this
machine has none.

## 6. A green `Deploy` run that deploys nothing

Run 48405826181 (`Deploy`, commit `9d9fc32`) reports **success**, but only the
`notify` job ran. The `staging` and `production` jobs are `skipped`, because
their condition is

```yaml
if: |
  (github.event_name == 'workflow_run' && github.event.workflow_run.conclusion == 'success' ...)
```

A `workflow_run` whose jobs are all skipped still concludes `success`. So the
badge and the Slack message say the deploy worked while nothing shipped. Read
the job list, not the run status, before trusting a deploy.

## 7. Reproduce locally

```bash
node scripts/ui-screenshots/check-routes.mjs      # passes
node scripts/check-api-contract.mjs               # fails: 12 mismatches
node --import tsx/esm --test server/*.test.ts     # 4 pass (proxy + health)
npm ci --dry-run --no-audit --no-fund             # root lockfile in sync

cd backend && go build ./... && go vet ./... && go test ./... -count=1
```

## 8. Order to fix

1. Section 4: add the ten missing endpoints or change the pages, and fix the two
   path bugs. This is the last `frontend` failure.
2. Section 5: read the `screenshot-smoke-run` artifact and fix the first failing
   check in `scripts/ci/screenshot-smoke.sh`.
3. Section 6: make the deploy job's status honest. Either let `staging` and
   `production` report `skipped` as a neutral result in the run summary, or add
   a step that fails the run when CI was red, so a green `Deploy` means something.
4. After that, `CI` should be fully green and `Deploy` should actually deploy.
