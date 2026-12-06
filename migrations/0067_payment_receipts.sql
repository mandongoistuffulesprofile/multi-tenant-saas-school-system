-- 0067_payment_receipts.sql — the receipt table the receipt endpoint writes to.
--
-- POST /api/v1/finance/receipts/:payment_id (Handler.RecordReceipt) issues a
-- receipt number from receipt_sequences and inserts the row into
-- payment_receipts. No migration created that table, so the endpoint failed with
-- "relation payment_receipts does not exist" on every database built from this
-- repository's migrations.
--
-- Shape follows the insert in internal/finance/service.go:
--   (tenant_id, payment_id, receipt_number, learner_id, amount, currency,
--    issued_at, issued_by, receipt_hash)
-- issued_by is the calling user's id as the API knows it (the middleware also
-- carries non-uuid ids such as service accounts), so it is character varying,
-- not uuid.

CREATE TABLE IF NOT EXISTS public.payment_receipts (
    receipt_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id character varying(50) NOT NULL,
    payment_id uuid NOT NULL,
    receipt_number character varying(64) NOT NULL,
    learner_id uuid,
    amount numeric(12,2) NOT NULL DEFAULT 0,
    currency character varying(3) NOT NULL DEFAULT 'KES',
    issued_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    issued_by character varying(64) NOT NULL DEFAULT '',
    receipt_hash character varying(64) NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- One receipt per payment per school. The endpoint maps this violation to
    -- 409 Conflict, so a retried request cannot issue a second receipt.
    CONSTRAINT uq_payment_receipts_payment UNIQUE (tenant_id, payment_id),
    CONSTRAINT uq_payment_receipts_number UNIQUE (tenant_id, receipt_number)
);

CREATE INDEX IF NOT EXISTS idx_payment_receipts_learner
    ON public.payment_receipts (tenant_id, learner_id);
CREATE INDEX IF NOT EXISTS idx_payment_receipts_issued_at
    ON public.payment_receipts (tenant_id, issued_at DESC);

ALTER TABLE public.payment_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_receipts FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.payment_receipts;
CREATE POLICY tenant_isolation ON public.payment_receipts
    USING (tenant_id = public.current_tenant_id())
    WITH CHECK (tenant_id = public.current_tenant_id());

DROP POLICY IF EXISTS platform_admin_bypass ON public.payment_receipts;
CREATE POLICY platform_admin_bypass ON public.payment_receipts
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

COMMENT ON TABLE public.payment_receipts IS
'One issued receipt per payment; the receipt hash is recomputed from the canonical fields and checked by the desk.';
