# Sealed document public verification contract

## What exists

- Route: `GET /v/:token` is mounted on the root router in a public block outside the
  authenticated API group.
- Lookup: `migrations/0064_sealed_public_verification.sql` adds
  `public.verify_public_document` and the minimal `GRANT EXECUTE`.
- Backend read path: `backend/internal/sealed/public.go` returns only doc-level public
  fields.
- Frontend fetch: `frontend/src/lib/api.ts` exposes `fetchPublicSealedDocument` and the
  `PublicSealedDocument` types. The app router exposes `/v/:token` as a public route.

## Response shape

The public response contains only:

- `doc_id`
- `tenant_id`
- `doc_type`
- `human_ref_code`
- `status`
- `sealed_at`
- `revoked_at`
- `revocation_reason`

It does **not** contain learner PII, signatory PNG keys, or sealed PDF keys.

## Behavior

- Unknown or not-yet-verifiable token: `404`.
- Known revoked document: `410 Gone`.
- Known publicly verifiable document: `200`.

## What this document does not claim

- It does not claim the sealing schema migration has been applied.
- It does not claim `issued_documents` already exists in any live database.
- It does not claim the frontend build or app runtime has been tested from this workspace.
- It does not assert any composer rendering features such as curved-arc text, oval
  geometry, alpha ink, QR badge rendering, or signature-fit geometry.
- It does not assert a specific per-IP rate-limit implementation for `/v/:token` beyond
  what is already in the repo's router.

## Sealing schema draft note

The sealing schema draft is `backend/migrations/0020_sealed_documents_and_signatories.sql`.
It is tracked in version control, but it is **not** in the root migration tree the runner
actually uses. The migration-path decision for that schema is still open.
