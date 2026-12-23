# CODEBASE_KNOWLEDGE.md — Section Plan (Skeleton)

Master document: `codebase-analysis-docs/CODEBASE_KNOWLEDGE.md`
Supplementary parts: `codebase-analysis-docs/assets/parts/`

## Environment constraints (recorded for all later slices)

- Workspace is OFFLINE: no network access.
- `go build` cannot run (backend/go.mod pins Go 1.26; installed toolchain is 1.23.5; toolchain download blocked).
- `frontend/node_modules` absent; `npm ci` blocked.
- Git push to origin is attempted after each verified commit; failures are recorded and commits stay local.
- All verification for this documentation task is structural: section presence, path-reference existence, balanced Mermaid fences, no secrets.

## Section plan (mandated order)

1. **High-Level Overview**
   - What the app is (multi-tenant Kenyan primary-school SaaS, "Shule Yetu" / SkulApp)
   - Who uses it (SaaS platform admin, school admin, bursar, teacher, parent, kitchen/gate staff)
   - Main features with business purpose
   - Feature-to-feature interactions at a high level
2. **Mid-Level Technical Notes**
   - Request lifecycle (middleware chain, per-request tenant transaction)
   - Tenant isolation: PostgreSQL RLS + `SET LOCAL app.current_tenant_id`
   - Background workers (allocation, outbox dispatcher, STK pusher, SMS)
   - Auth: JWT, OTP, password recovery/security questions, invites, tenant switch
   - M-Pesa Daraja integration pattern (durable inbox, callbacks, token auth)
   - Migrations & versioning (checksummed, advisory-locked runner)
3. **Deep Reference**
   - Route map: all 44 domain packages + routes from backend/cmd/api/server.go
   - Data model (ER diagram, Mermaid, derived from migrations 0000–0065)
   - Background worker details
   - Security model (RLS, sealed documents, DPIA/compliance)
   - Audit trail
4. **Feature-by-Feature Breakdown**
   - For each major feature: business purpose, entry points (routes + pages), service/handler, DB tables, side effects, cross-feature interactions
5. **Architecture Diagram** (Mermaid)
6. **Data Flow Diagram** (Mermaid sequence: request → middleware → handler → DB → worker → response)
7. **ER Diagram** (Mermaid, derived from migrations)
8. **Things You Must Know Before Changing Code** (gotchas)
9. **Glossary** (Kenyan school domain terms + system terms)
10. **Appendix**
    - File index (top 50 prioritized files)
    - Assumptions table with confidence levels
    - Open questions

## Part files (authored in FEAT-002 / FEAT-003, assembled in FEAT-004)

| Part | Contents |
|------|----------|
| `parts/01-overview.md` | High-level overview, users, feature map |
| `parts/02-architecture.md` | Request lifecycle, middleware, workers, diagrams |
| `parts/03-backend-domains.md` | All 44 domain packages + route map |
| `parts/04-data-model.md` | ER model, migrations history, RLS patterns |
| `parts/05-mpesa-payments.md` | Daraja, holding tank, forensic ledger, sealed docs |
| `parts/06-frontend.md` | SPA architecture, pages, services, role portals |
| `parts/07-deployment-ops.md` | Docker/Caddy/PgBouncer, deploy scripts, runbook |
| `parts/08-feature-catalog.md` | Feature → business purpose → endpoints/pages |
| `parts/09-gotchas.md` | Things You Must Know Before Changing Code |
| `parts/10-glossary.md` | Domain + system glossary |
