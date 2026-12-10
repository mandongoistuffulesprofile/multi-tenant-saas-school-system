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

## 4. Fixed: the 12 SPA calls that had no Go route

`node scripts/check-api-contract.mjs` used to exit 1 with `12 unmatched of 215
distinct calls, against 308 registered routes`. `server/mockApi.ts` answered all
12, so the demo worked and nobody noticed the Go API never had them. They are
now served, and the checker reports `215 distinct SPA calls match 319
registered routes`.

| SPA call | Fix |
| --- | --- |
| `GET /school/customizations` | new; reads `school_settings` key `customizations` |
| `PUT /school/customizations` | new; writes the same row, bumps `version` |
| `PATCH /calendar/years/:id/current` | new; clears the flag on the other years in one `UPDATE` |
| `PATCH /calendar/terms/:id/current` | new; same for terms |
| `PATCH /school/integrations/channels/:id` | new; `status` and `is_default` |
| `DELETE /school/integrations/channels/:id` | new; 404 when the id is not the tenant's |
| `PATCH /compliance/retention-policies/:id` | new; days, action and active flag |
| `POST /curriculum/versions` | path bug in the SPA: now `POST /platform/curriculum/versions` (route already existed) |
| `PATCH /platform/curriculum/versions/:id` | new; label, description, effective date, `is_published` |
| `POST /platform/integrations/ping` | new; database round trip only, and the answer says so |
| `PATCH /platform/subscriptions/:id` | new; plan, status, auto-renew |
| `POST /platform/tenants/:id/setup/clone-from` | new; copies calendar, streams, class groups, fee categories, fee structures and payment channels from the source school |

Two other bugs turned up while wiring these:

- `POST /school/integrations/channels` answered 500 for every call:
  `CreatePaymentChannel` passed a `[]string` to lib/pq without `pq.Array`.
  The Integrations page could not add a channel at all.
- Nothing wrote `school_settings` under a customisation key before, so the
  office settings page saved into the mock and lost the change on reload.

Do **not** add any of these to `ALLOWED_DYNAMIC` in
`scripts/check-api-contract.mjs`. That list is for paths the checker cannot
read, not for routes that are missing.

## 5. Fixed: `screenshot-smoke`

Failing step: "Seed a tenant, serve, and capture critical routes"
(`scripts/ci/screenshot-smoke.sh`). Go, Node, the frontend build and
puppeteer-core all pass; the script itself seeds a tenant, starts the API and
the preview server, logs in through the proxy, then drives Chrome.

Reproduced by running the script against PostgreSQL, Redis, the Go API and the
built SPA in this workspace, with Chrome for Testing 148 and the fonts and
shared libraries it needs. Three checks failed, in this order:

1. **First failure — `/parent/forgot`, "only 38 chars of text (min 120)".**
   The screen is a heading, one email field, one button and a back link, so it
   is far under the 120-character floor every route inherits. It now has
   `minText: 30` in `routes.mjs`, next to the same kind of override for
   `/select-school`.
2. **`/select-school`, "page shows Something went wrong"** with
   `TypeError: Cannot read properties of undefined (reading 'toLowerCase')`.
   `GET /me/memberships` returned `tenant_id`, `school_name`, `subdomain` and
   `role` only, while `RoleCard` reads `status`. `loadMemberships` now also
   returns `status`, `county` and `school_type`, and `RoleCard` falls back to
   "active" so one bad row cannot blank the whole picker.
3. **429 Too Many Requests from `/assessment` onward.** The sweep asks one
   tenant for far more than 600 requests a minute and tripped the per-tenant
   safety valve, so pages failed on an API 429 that is not the page's fault.
   `RATE_LIMIT_TENANT_PER_MINUTE` now overrides the 600 default, and
   `screenshot-smoke.sh` sets it to 100000 for its throwaway API. Production
   leaves the variable unset.

After the fixes the whole script passes: focused capture 21/21, sweep 72
passed, 0 failed, 2 skipped (the two dev-only routes).

## 6. Fixed: a green `Deploy` run that deploys nothing

Run 48405826181 (`Deploy`, commit `9d9fc32`) reported **success**, but only the
`notify` job ran. `staging` and `production` were `skipped` because their
condition required `github.event.workflow_run.conclusion == 'success'`, and a
`workflow_run` whose jobs are all skipped still concludes `success`. The badge
and the Slack message said the deploy worked while nothing shipped.

`deploy.yml` now starts with a `gate` job that always runs and **fails** unless
the commit has a green CI run, so a red CI run produces a red Deploy run that
says nothing deployed. `staging` and `production` both `needs: [gate]`: when the
gate fails they are skipped, not run. `notify` now also lists the gate result
and reports "nothing deployed" when no environment ran.

```yaml
gate:
  name: CI result
  steps:
    - name: Require a green CI run
      run: |
        will_deploy=1        # 0 for a workflow_run whose CI branch is not main
        ...                  # fail with "no deploy job runs ..."
        green=$(curl .../actions/workflows/ci.yml/runs?head_sha=$HEAD_SHA | jq '...')
        if [ "${green:-0}" -eq 0 ]; then exit 1; fi
```

The gate used to trust the event and the payload, which left two holes. A tag
push or a manual run carried no CI payload, so it printed "no CI result gates
this run" and passed: a release could ship a commit that never reached CI. A
`workflow_run` on a branch other than `main` skipped both deploy jobs and still
left a green run.

Now, for every trigger:

1. The gate asks the Actions API for the CI runs at that commit
   (`GET /repos/{repo}/actions/workflows/ci.yml/runs?head_sha=…`) and fails
   unless one is `completed` with `conclusion: success`. A failed API call also
   fails, so it fails closed. This needs `actions: read`, which `deploy.yml`
   grants.
2. The gate fails when no deploy job will run for the event: a `workflow_run`
   whose `head_branch` is not `main`, or a `push` that is not a `v*` tag.


A green `Deploy` now means one of these:

- `workflow_run` on `main` with CI green: `staging` deployed and passed its
  `/health/ready` smoke test;
- `v*` tag or a manual dispatch: that commit had a green CI run, and
  `production` deployed and passed the same check, or is waiting for the
  environment reviewer.

## 7. Reproduce locally

```bash
node scripts/ui-screenshots/check-routes.mjs      # passes
node scripts/check-api-contract.mjs               # fails: 12 mismatches
node --import tsx/esm --test server/*.test.ts     # 4 pass (proxy + health)
npm ci --dry-run --no-audit --no-fund             # root lockfile in sync

cd backend && go build ./... && go vet ./... && go test ./... -count=1
```

## 8. Order to fix

1. `CI` should now be fully green; watch the next run to confirm that
   `screenshot-smoke` passes on the runner too.
