-- 0065_sealed_documents.sql — sealed issued documents, signatory assets, and audit trail
--
-- Live migration for the sealing schema, placed in the root migrations/ tree so
-- backend/internal/database/migrate.go can apply it.
--
-- Sequence decision: this is the next root migration after
-- migrations/0064_sealed_public_verification.sql.
--
-- Dependencies: this migration defines public.issued_documents. The public verification
-- function in migrations/0064_sealed_public_verification.sql reads that table, so the
-- verification function migration must already exist or be applied first.
--
-- Canonical baseline anchors read from migrations/0001_baseline.sql:
--   public.learners(learner_id uuid PK, admission_number character varying(50), tenant_id character varying(50))
--   public.invoices(invoice_id uuid PK, tenant_id character varying(50), learner_id uuid, invoice_number character varying(50))
--   public.payments(payment_id uuid PK, tenant_id character varying(50), learner_id uuid, mpesa_trans_id character varying(100))
--   public.mpesa_transactions(trans_id uuid PK, external_trans_id character varying(100), bill_ref character varying(100), msisdn_masked character varying(20), amount numeric(12,2))
--   public.mpesa_stk_requests(stk_id uuid PK, checkout_request_id character varying(100), mpesa_trans_id character varying(100), status character varying(20))
--   public.current_tenant_id() -> current_setting('app.current_tenant_id', true)::character varying
--
-- Style anchors matched from the baseline and the project's existing immutability/audit migration:
--   UUID PKs via gen_random_uuid()
--   tenant_id character varying(50) NOT NULL
--   money numeric(12,2)
--   FORCE ROW LEVEL SECURITY + isolation policy on every tenant-scoped table
--   idempotency keys where client/retries can replay
--   append-only audit_events-pattern status transitions
--   BEFORE UPDATE OR DELETE immutability guard on issued_documents for non-administration roles
--
-- No explicit BEGIN/COMMIT: cmd/migrate wraps every file in one transaction,
-- and a statement-level COMMIT here leaves the runner's transaction idle.

-- 1. Sealed issued documents
CREATE TABLE IF NOT EXISTS public.issued_documents (
    doc_id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id character varying(50) NOT NULL,
    school_id character varying(50) NOT NULL,
    doc_type character varying(40) NOT NULL,
    human_ref_code character varying(60) NOT NULL,
    learner_id uuid NOT NULL REFERENCES public.learners(learner_id),
    admission_number character varying(50) NOT NULL,
    linked_invoice_id uuid REFERENCES public.invoices(invoice_id),
    linked_payment_id uuid REFERENCES public.payments(payment_id),
    linked_mpesa_trans_id character varying(100),
    primary_signatory_name character varying(150) NOT NULL,
    primary_office_title character varying(120) NOT NULL,
    primary_signature_r2_key character varying(255) NOT NULL,
    secondary_signatory_name character varying(150),
    secondary_signature_r2_key character varying(255),
    qr_verify_token character varying(36) NOT NULL,
    gate_pin_code character varying(10),
    status character varying(20) NOT NULL DEFAULT 'APPROVED_UNRENDERED',
    frozen_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
    payload_hash character varying(64) NOT NULL,
    sealed_pdf_r2_key character varying(255),
    sealed_at timestamp with time zone,
    sealed_by uuid,
    revoked_at timestamp with time zone,
    revoked_by uuid,
    revocation_reason character varying(255),
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT issued_documents_pkey PRIMARY KEY (doc_id),
    CONSTRAINT issued_documents_tenant_school_ref_key UNIQUE (tenant_id, school_id, human_ref_code),
    CONSTRAINT issued_documents_status_check CHECK (status IN ('APPROVED_UNRENDERED','SEALED','REVOKED'))
);

-- 2. Signatory assets stored by private R2/S3 key only; no public asset URLs in schema
CREATE TABLE IF NOT EXISTS public.signatory_assets (
    asset_id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id character varying(50) NOT NULL,
    school_id character varying(50) NOT NULL,
    signatory_role character varying(40) NOT NULL,
    signatory_name character varying(150) NOT NULL,
    office_title character varying(120),
    r2_key character varying(255) NOT NULL,
    file_name character varying(255),
    mime_type character varying(100) DEFAULT 'image/png',
    width integer,
    height integer,
    created_by uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT signatory_assets_pkey PRIMARY KEY (asset_id),
    CONSTRAINT signatory_assets_tenant_role_name_key UNIQUE (tenant_id, school_id, signatory_role, signatory_name)
);

-- 3. Append-only status transition audit trail
CREATE TABLE IF NOT EXISTS public.issued_document_transitions (
    transition_id bigserial NOT NULL,
    doc_id uuid NOT NULL,
    tenant_id character varying(50) NOT NULL,
    from_status character varying(20) NOT NULL,
    to_status character varying(20) NOT NULL,
    changed_by uuid NOT NULL,
    reason character varying(255),
    snapshot_before jsonb NOT NULL DEFAULT '{}'::jsonb,
    snapshot_after jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT issued_document_transitions_pkey PRIMARY KEY (transition_id)
);

-- 4. Issuance request idempotency
CREATE TABLE IF NOT EXISTS public.sealed_document_requests (
    request_id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id character varying(50) NOT NULL,
    doc_id uuid NOT NULL,
    requested_by uuid NOT NULL,
    idempotency_key character varying(255) NOT NULL,
    requested_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT sealed_document_requests_pkey PRIMARY KEY (request_id),
    CONSTRAINT sealed_document_requests_idempotency_key_key UNIQUE (idempotency_key)
);

-- Operational note (keeps schema intent visible to reviewers):
--   sealed_document_requests.idempotency_key is the replay lock for issuance and
--   batch-approval requests. Sealing handlers must treat an existing matching
--   idempotency_key as a safe replay, not a new issuance.
--
--   Leave-out approval is the tenant-routed path that produces the gate SMS/CDK
--   for a cleared admission number. It does not change the verification view; it
--   only transitions the relevant issued document toward SEALED when authorized.

-- 5. Public verification view: zero learner PII
-- NOTE: This repo's canonical baseline does not have a public.schools table. The
-- school identity for public verification (name/subdomain) should be resolved from
-- the app's real school-root table or school-lookup path once that is confirmed.
-- Until then, this view returns only doc-level fields and no learner PII.
CREATE OR REPLACE VIEW public.v_public_document_verification AS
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
WHERE d.status <> 'APPROVED_UNRENDERED';

-- 6. RLS on all new tenant-scoped tables, plus a public-read policy only on the verification view
ALTER TABLE public.issued_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.issued_documents FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS issued_documents_isolation ON public.issued_documents;
CREATE POLICY issued_documents_isolation ON public.issued_documents
    USING (tenant_id = public.current_tenant_id())
    WITH CHECK (tenant_id = public.current_tenant_id());

ALTER TABLE public.signatory_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.signatory_assets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS signatory_assets_isolation ON public.signatory_assets;
CREATE POLICY signatory_assets_isolation ON public.signatory_assets
    USING (tenant_id = public.current_tenant_id())
    WITH CHECK (tenant_id = public.current_tenant_id());

ALTER TABLE public.issued_document_transitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.issued_document_transitions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS issued_document_transitions_isolation ON public.issued_document_transitions;
CREATE POLICY issued_document_transitions_isolation ON public.issued_document_transitions
    USING (tenant_id = public.current_tenant_id())
    WITH CHECK (tenant_id = public.current_tenant_id());

ALTER TABLE public.sealed_document_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sealed_document_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS sealed_document_requests_isolation ON public.sealed_document_requests;
CREATE POLICY sealed_document_requests_isolation ON public.sealed_document_requests
    USING (tenant_id = public.current_tenant_id())
    WITH CHECK (tenant_id = public.current_tenant_id());

-- A view cannot carry a policy (policies are table-only), and the base table's
-- forced RLS would filter an anonymous read of this view down to nothing anyway.
-- The public path is the SECURITY DEFINER function in 0064, so the view is left
-- without a policy and without a grant to PUBLIC.
REVOKE ALL ON public.v_public_document_verification FROM PUBLIC;

-- 7. Indexes
CREATE INDEX IF NOT EXISTS idx_issued_documents_tenant_status ON public.issued_documents (tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_issued_documents_school_ref ON public.issued_documents (tenant_id, school_id, human_ref_code);
CREATE INDEX IF NOT EXISTS idx_issued_documents_qr_token ON public.issued_documents (qr_verify_token);
CREATE INDEX IF NOT EXISTS idx_issued_documents_learner ON public.issued_documents (tenant_id, learner_id);
CREATE INDEX IF NOT EXISTS idx_issued_documents_status_revoked ON public.issued_documents (status, revoked_at) WHERE status = 'REVOKED';

CREATE INDEX IF NOT EXISTS idx_signatory_assets_tenant_role ON public.signatory_assets (tenant_id, school_id, signatory_role);
CREATE INDEX IF NOT EXISTS idx_signatory_assets_r2_key ON public.signatory_assets (r2_key);

CREATE INDEX IF NOT EXISTS idx_issued_document_transitions_doc ON public.issued_document_transitions (doc_id);
CREATE INDEX IF NOT EXISTS idx_issued_document_transitions_tenant ON public.issued_document_transitions (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sealed_document_requests_idempotency ON public.sealed_document_requests (idempotency_key);
CREATE INDEX IF NOT EXISTS idx_sealed_document_requests_doc ON public.sealed_document_requests (doc_id);

-- 8. Immutability trigger for issued_documents (blocks app-role UPDATE/DELETE)
CREATE OR REPLACE FUNCTION public.issued_documents_prevent_modification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    IF current_setting('role', true) = 'postgres' THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' OR TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'issued_documents is immutable: % not allowed', TG_OP
            USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS issued_documents_immutable ON public.issued_documents;
CREATE TRIGGER issued_documents_immutable
    BEFORE UPDATE OR DELETE ON public.issued_documents
    FOR EACH ROW EXECUTE FUNCTION public.issued_documents_prevent_modification();

-- 9. Status transition audit trigger (append-only audit_events style)
CREATE OR REPLACE FUNCTION public.audit_issued_document_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
        INSERT INTO public.audit_events
            (audit_id, tenant_id, user_id, action, table_name, record_id, old_values, new_values, reason, created_at)
        VALUES
            (gen_random_uuid(), NEW.tenant_id, COALESCE(NEW.sealed_by, NEW.revoked_by), 'STATUS_CHANGE',
             'issued_documents', NEW.doc_id,
             jsonb_build_object('status', OLD.status),
             jsonb_build_object('status', NEW.status),
             COALESCE(NEW.revocation_reason, 'status transition'),
             COALESCE(NEW.sealed_at, NEW.revoked_at, CURRENT_TIMESTAMP));
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS audit_issued_document_status_change ON public.issued_documents;
CREATE TRIGGER audit_issued_document_status_change
    AFTER UPDATE OF status ON public.issued_documents
    FOR EACH ROW EXECUTE FUNCTION public.audit_issued_document_transition();

-- 10. updated_at helper for new tables (same style as the project's existing helper)
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS update_issued_documents_updated_at ON public.issued_documents;
CREATE TRIGGER update_issued_documents_updated_at
    BEFORE UPDATE ON public.issued_documents
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS update_signatory_assets_updated_at ON public.signatory_assets;
CREATE TRIGGER update_signatory_assets_updated_at
    BEFORE UPDATE ON public.signatory_assets
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
