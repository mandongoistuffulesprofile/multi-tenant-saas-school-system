-- 0090_refund_workflow.sql — controls for overpayment credits and fee refunds.
--
-- Credits already hold money received above the billed fees. A school can now
-- refund part or all of an unapplied credit. A refund moves through:
-- PENDING -> APPROVED -> COMPLETED, or PENDING/APPROVED -> REJECTED.
-- Only one user requests and another approves. The refund is paid by CASH,
-- BANK, CHEQUE or MPESA and the ledger moves the liability (fees in advance)
-- to the cash/bank/M-Pesa account when it completes.

ALTER TABLE public.credits
    ADD COLUMN IF NOT EXISTS refunded_amount numeric(12,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.credits'::regclass
          AND conname = 'credits_status_chk'
    ) THEN
        ALTER TABLE public.credits DROP CONSTRAINT credits_status_chk;
    END IF;
    ALTER TABLE public.credits
        ADD CONSTRAINT credits_status_chk
        CHECK (status IN ('UNAPPLIED', 'PARTIALLY_APPLIED', 'APPLIED', 'VOID', 'REFUNDED'));
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.credits'::regclass
          AND conname = 'credits_refunded_within_amount_chk'
    ) THEN
        ALTER TABLE public.credits
            ADD CONSTRAINT credits_refunded_within_amount_chk
            CHECK (refunded_amount >= 0 AND applied_amount + refunded_amount <= amount);
    END IF;
END $$;

ALTER TABLE public.refunds
    ALTER COLUMN payment_id DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS refund_reference character varying(64),
    ADD COLUMN IF NOT EXISTS learner_id uuid,
    ADD COLUMN IF NOT EXISTS credit_id uuid,
    ADD COLUMN IF NOT EXISTS method character varying(20) NOT NULL DEFAULT 'CASH',
    ADD COLUMN IF NOT EXISTS destination character varying(255) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS notes text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS approved_by uuid,
    ADD COLUMN IF NOT EXISTS approved_at timestamp with time zone,
    ADD COLUMN IF NOT EXISTS approval_note text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS rejected_by uuid,
    ADD COLUMN IF NOT EXISTS rejected_at timestamp with time zone,
    ADD COLUMN IF NOT EXISTS rejection_reason text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS processed_reference character varying(120) NOT NULL DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS uq_refunds_tenant_reference
    ON public.refunds (tenant_id, refund_reference)
    WHERE refund_reference IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_refunds_tenant_credit
    ON public.refunds (tenant_id, credit_id)
    WHERE credit_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_refunds_tenant_status
    ON public.refunds (tenant_id, status, created_at DESC);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.refunds'::regclass
          AND conname = 'refunds_status_chk'
    ) THEN
        ALTER TABLE public.refunds
            ADD CONSTRAINT refunds_status_chk
            CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'COMPLETED', 'CANCELLED')) NOT VALID;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.refunds'::regclass
          AND conname = 'refunds_amount_positive_chk'
    ) THEN
        ALTER TABLE public.refunds
            ADD CONSTRAINT refunds_amount_positive_chk
            CHECK (amount > 0) NOT VALID;
    END IF;
END $$;

-- Rebuild the learner prepayment view so refunded credit is no longer counted
-- as money available to spend on fees.
CREATE OR REPLACE VIEW public.v_learner_prepayment
    WITH (security_invoker = true) AS
WITH credit AS (
    SELECT tenant_id,
           learner_id,
           COALESCE(SUM(amount) FILTER (WHERE status NOT IN ('VOID', 'REFUNDED')), 0) AS credit_created,
           COALESCE(SUM(applied_amount) FILTER (WHERE status NOT IN ('VOID', 'REFUNDED')), 0) AS credit_applied,
           COALESCE(SUM(amount - applied_amount - refunded_amount)
                    FILTER (WHERE status NOT IN ('VOID', 'REFUNDED')), 0) AS credit_outstanding
      FROM public.credits
     GROUP BY tenant_id, learner_id
), spent AS (
    SELECT pa.tenant_id, i.learner_id, COALESCE(SUM(pa.allocated_amount), 0) AS credit_allocated
      FROM public.payment_allocations pa
      JOIN public.invoices i ON i.invoice_id = pa.invoice_id AND i.tenant_id = pa.tenant_id
     WHERE pa.source IN ('CREDIT', 'REVERSAL') AND pa.credit_id IS NOT NULL
     GROUP BY pa.tenant_id, i.learner_id
)
SELECT c.tenant_id,
       c.learner_id,
       c.credit_created,
       c.credit_applied,
       c.credit_outstanding,
       COALESCE(s.credit_allocated, 0)::numeric(12,2) AS credit_allocated,
       (c.credit_applied - COALESCE(s.credit_allocated, 0))::numeric(12,2) AS credit_delta
  FROM credit c
  LEFT JOIN spent s ON s.tenant_id = c.tenant_id AND s.learner_id = c.learner_id;
