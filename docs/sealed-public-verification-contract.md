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

## Sealing schema note

- Applyable live migration: `migrations/0065_sealed_documents.sql`, placed in the root
  migration tree the runner uses.
- Public verification function: `migrations/0064_sealed_public_verification.sql`, in the
  same root tree.
- Reviewed source artifact for the schema: `backend/migrations/0020_sealed_documents_and_
  signatories.sql` was the reviewed draft and has been removed from version control once the
  cleaned live migration was placed in `migrations/0065_sealed_documents.sql`.

The public verification function depends on `issued_documents` existing, so it should be
applied only after the schema it reads exists.
