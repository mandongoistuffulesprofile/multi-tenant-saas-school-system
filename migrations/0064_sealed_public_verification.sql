-- 0064_sealed_public_verification.sql — public verification SQL function for sealed documents
-- Anchored to the project's root migration runner in backend/internal/database/migrate.go,
-- which applies only root-level migrations/*.sql files matching 00XX_*.sql.
--
-- Schema dependency: this function reads public.issued_documents, which is created by
-- backend/migrations/0020_sealed_documents_and_signatories.sql. That file is the current
-- sealing schema draft. The next live sealing schema migration must be placed into this
-- root migrations/ tree with the correct sequence number before this function can be applied
-- in a live database that does not already have issued_documents.
--
-- Public contract:
--   - Zero learner PII returned.
--   - REVOKED documents return a 410-style row so the backend can respond 410 Gone.
--   - APPROVED_UNRENDERED documents are not publicly verifiable yet.
--   - Unknown tokens return no row.
--
-- No explicit BEGIN/COMMIT: cmd/migrate wraps every file in one transaction,
-- and a statement-level COMMIT here leaves the runner's transaction idle.

-- Security-definer lookup used by the public verification route.
-- It must not reveal signatory PNG keys, sealed PDF keys, or learner PII.
CREATE OR REPLACE FUNCTION public.verify_public_document(p_qr_verify_token character varying)
RETURNS TABLE (
    doc_id uuid,
    tenant_id character varying,
    doc_type character varying,
    human_ref_code character varying,
    status character varying,
    sealed_at timestamp with time zone,
    revoked_at timestamp with time zone,
    revocation_reason character varying
)
LANGUAGE plpgsql
SECURITY DEFINER
STRICT
AS $$
BEGIN
    RETURN QUERY
    SELECT
        d.doc_id,
        d.tenant_id,
        d.doc_type,
        d.human_ref_code,
        d.status,
        d.sealed_at,
        d.revoked_at,
        d.revocation_reason
    FROM public.issued_documents d
    WHERE d.qr_verify_token = p_qr_verify_token
      AND d.status <> 'APPROVED_UNRENDERED';
END;
$$;

-- Grant the minimal access needed for the public route to call the function.
-- The function itself selects from issued_documents, which is RLS-enforced, but the
-- public route should rely on the function boundary rather than ad-hoc table access.
REVOKE ALL ON FUNCTION public.verify_public_document(character varying) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_public_document(character varying) TO PUBLIC;
