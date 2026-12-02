# Sealed document migration runner note

The project's migration runner is `backend/internal/database/migrate.go`. It applies
only root-level `migrations/*.sql` files matching `00XX_*.sql`, sorted naturally. It
does **not** apply files under `backend/migrations/`.

Current status of the sealing schema work:

- `backend/migrations/0020_sealed_documents_and_signatories.sql` is the reviewed sealing
  schema draft. It is tracked in version control, but it is not in the runner's root
  migration tree.
- `migrations/0064_sealed_public_verification.sql` adds the public verification SQL
  function and is in the runner's root migration tree. It depends on
  `issued_documents` existing, which is created by the sealing schema draft.

Next step before this is applied in a live database:

1. Decide which root-level migration sequence number and location the actual live sealing
   schema migration should use.
2. Move or rewrite the sealing schema migration into the root `migrations/` tree if it is
   intended to be applied by this runner.
3. Apply the public verification function migration only after the schema it reads exists.

This note is informational. It does not change which files are applied.
