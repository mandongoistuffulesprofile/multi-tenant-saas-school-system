# Sealed document migration path note

## What is real right now

- Applicable runner: `backend/internal/database/migrate.go`. It applies only root-level
  `migrations/*.sql` files matching `00XX_*.sql`, sorted naturally. It does **not** apply
  files under `backend/migrations/`.
- Public verification function: `migrations/0064_sealed_public_verification.sql` is in the
  runner's root tree. It defines `public.verify_public_document` and the minimal
  `GRANT EXECUTE`. It reads `public.issued_documents`.
- Sealing schema draft: `backend/migrations/0020_sealed_documents_and_signatories.sql` is
  tracked in version control. That file is **not** in the runner's root migration tree, so
  it is a draft/schema-plan artifact for this project, not a file the runner will apply as-is.

## What is not decided

- The live next migration sequence number for the sealing schema.
- Whether the sealing schema migration should live in `migrations/` or elsewhere.
- Whether `issued_documents` already exists in any live database.

## One concrete dependency

- The public verification function depends on `issued_documents` existing. It should be
  applied only after the schema it reads exists.
