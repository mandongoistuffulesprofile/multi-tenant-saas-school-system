-- 0087_finance_allocation_ledger.sql
--
-- Port the DBEC finance allocation ledger onto the current main schema.
-- Everything here is additive and idempotent:
--
--   1. Unify the invoice status vocabulary on 'PAID' and report old
--      OUTSTANDING rows according to their balances.
--   2. Make every receipt settle invoice LINES, with unapplied money held as
--      an explicit credit and reversals kept as negative rows.
--   3. Add the read models used by the allocator, the reconciliation worker
--      and the finance screens.
--   4. Record nightly allocation reconciliation findings, and let the worker
--      enumerate tenants from schools under RLS.

-- ----------------------------------------------------------------------------
-- 1. Invoice status vocabulary and hot-path indexes
-- ----------------------------------------------------------------------------
UPDATE public.invoices SET status = 'PAID' WHERE status = 'FULLY_PAID';

UPDATE public.invoices
   SET status = CASE
                    WHEN amount_outstanding <= 0 AND amount_paid > 0 THEN 'PAID'
                    WHEN amount_paid > 0 THEN 'PARTIALLY_PAID'
                    ELSE 'ISSUED'
                END,
       updated_at = CURRENT_TIMESTAMP
 WHERE status = 'OUTSTANDING';

CREATE INDEX IF NOT EXISTS idx_invoices_tenant_learner_outstanding
    ON public.invoices (tenant_id, learner_id)
    WHERE amount_outstanding > 0;

CREATE INDEX IF NOT EXISTS idx_invoices_tenant_learners_open
    ON public.invoices (tenant_id, learner_id, status)
    WHERE status IN ('ISSUED', 'PARTIALLY_PAID', 'OVERDUE');

-- ----------------------------------------------------------------------------
-- 2. Invoice lines can be cancelled without deleting history
-- ----------------------------------------------------------------------------
ALTER TABLE public.invoice_lines
    ADD COLUMN IF NOT EXISTS status character varying(20) NOT NULL DEFAULT 'BILLED';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.invoice_lines'::regclass
          AND conname = 'invoice_lines_status_chk'
    ) THEN
        ALTER TABLE public.invoice_lines
            ADD CONSTRAINT invoice_lines_status_chk
            CHECK (status IN ('BILLED', 'CANCELLED')) NOT VALID;
    END IF;
END $$;

DO $$
BEGIN
    ALTER TABLE public.invoice_lines VALIDATE CONSTRAINT invoice_lines_status_chk;
EXCEPTION WHEN OTHERS THEN
    -- Tolerate legacy rows that fail the new check; the constraint stays
    -- NOT VALID so new writes are still enforced.
    NULL;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Line-level allocation ledger
-- ----------------------------------------------------------------------------
ALTER TABLE public.payment_allocations
    ADD COLUMN IF NOT EXISTS invoice_line_id uuid,
    ADD COLUMN IF NOT EXISTS votehead_id uuid,
    ADD COLUMN IF NOT EXISTS credit_id uuid,
    ADD COLUMN IF NOT EXISTS source character varying(10) NOT NULL DEFAULT 'RECEIPT',
    ADD COLUMN IF NOT EXISTS rule character varying(10),
    ADD COLUMN IF NOT EXISTS reverses_allocation_id uuid,
    ADD COLUMN IF NOT EXISTS created_by uuid;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.payment_allocations'::regclass
          AND conname = 'payment_allocations_source_chk'
    ) THEN
        ALTER TABLE public.payment_allocations
            ADD CONSTRAINT payment_allocations_source_chk
            CHECK (source IN ('RECEIPT', 'CREDIT', 'REVERSAL')) NOT VALID;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.payment_allocations'::regclass
          AND conname = 'payment_allocations_amount_nonzero_chk'
    ) THEN
        ALTER TABLE public.payment_allocations
            ADD CONSTRAINT payment_allocations_amount_nonzero_chk
            CHECK (allocated_amount <> 0) NOT VALID;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.payment_allocations'::regclass
          AND conname = 'payment_allocations_line_fkey'
    ) THEN
        ALTER TABLE public.payment_allocations
            ADD CONSTRAINT payment_allocations_line_fkey
            FOREIGN KEY (invoice_line_id) REFERENCES public.invoice_lines (line_id)
            ON DELETE SET NULL NOT VALID;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.payment_allocations'::regclass
          AND conname = 'payment_allocations_credit_fkey'
    ) THEN
        ALTER TABLE public.payment_allocations
            ADD CONSTRAINT payment_allocations_credit_fkey
            FOREIGN KEY (credit_id) REFERENCES public.credits (credit_id)
            ON DELETE SET NULL NOT VALID;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.payment_allocations'::regclass
          AND conname = 'payment_allocations_reverses_fkey'
    ) THEN
        ALTER TABLE public.payment_allocations
            ADD CONSTRAINT payment_allocations_reverses_fkey
            FOREIGN KEY (reverses_allocation_id) REFERENCES public.payment_allocations (allocation_id)
            ON DELETE SET NULL NOT VALID;
    END IF;
END $$;

DO $$
BEGIN
    BEGIN ALTER TABLE public.payment_allocations VALIDATE CONSTRAINT payment_allocations_source_chk; EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN ALTER TABLE public.payment_allocations VALIDATE CONSTRAINT payment_allocations_amount_nonzero_chk; EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN ALTER TABLE public.payment_allocations VALIDATE CONSTRAINT payment_allocations_line_fkey; EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN ALTER TABLE public.payment_allocations VALIDATE CONSTRAINT payment_allocations_credit_fkey; EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN ALTER TABLE public.payment_allocations VALIDATE CONSTRAINT payment_allocations_reverses_fkey; EXCEPTION WHEN OTHERS THEN NULL; END;
END $$;

-- Idempotency keys are per source: a receipt settles a line once, a credit
-- settles a line once, and a reversal reverses a row once. The old
-- (payment_id, invoice_id) index blocked a later credit application from the
-- same payment, so it is replaced by these partial keys.
DROP INDEX IF EXISTS uq_payment_allocations_payment_invoice;

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_allocations_receipt_line
    ON public.payment_allocations (payment_id, invoice_line_id)
    WHERE source = 'RECEIPT' AND invoice_line_id IS NOT NULL AND reverses_allocation_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_allocations_credit_line
    ON public.payment_allocations (credit_id, invoice_line_id)
    WHERE credit_id IS NOT NULL AND reverses_allocation_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_allocations_legacy_invoice
    ON public.payment_allocations (payment_id, invoice_id)
    WHERE invoice_line_id IS NULL AND source = 'RECEIPT' AND reverses_allocation_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_allocations_reversal
    ON public.payment_allocations (reverses_allocation_id)
    WHERE reverses_allocation_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payment_allocations_tenant_line
    ON public.payment_allocations (tenant_id, invoice_line_id)
    WHERE invoice_line_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payment_allocations_tenant_votehead
    ON public.payment_allocations (tenant_id, votehead_id)
    WHERE votehead_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 4. Unapplied receipts are a liability, not lost money
-- ----------------------------------------------------------------------------
ALTER TABLE public.credits
    ADD COLUMN IF NOT EXISTS applied_amount numeric(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS status character varying(20) NOT NULL DEFAULT 'UNAPPLIED',
    ADD COLUMN IF NOT EXISTS updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.credits'::regclass
          AND conname = 'credits_applied_within_amount_chk'
    ) THEN
        ALTER TABLE public.credits
            ADD CONSTRAINT credits_applied_within_amount_chk
            CHECK (applied_amount >= 0 AND applied_amount <= amount) NOT VALID;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.credits'::regclass
          AND conname = 'credits_status_chk'
    ) THEN
        ALTER TABLE public.credits
            ADD CONSTRAINT credits_status_chk
            CHECK (status IN ('UNAPPLIED', 'PARTIALLY_APPLIED', 'APPLIED', 'VOID')) NOT VALID;
    END IF;
END $$;

DO $$
BEGIN
    BEGIN ALTER TABLE public.credits VALIDATE CONSTRAINT credits_applied_within_amount_chk; EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN ALTER TABLE public.credits VALIDATE CONSTRAINT credits_status_chk; EXCEPTION WHEN OTHERS THEN NULL; END;
END $$;

CREATE INDEX IF NOT EXISTS idx_credits_tenant_learner_open
    ON public.credits (tenant_id, learner_id)
    WHERE status IN ('UNAPPLIED', 'PARTIALLY_APPLIED');

-- ----------------------------------------------------------------------------
-- 5. Fee category -> votehead mapping used by the allocation planner
-- ----------------------------------------------------------------------------
ALTER TABLE public.fee_categories
    ADD COLUMN IF NOT EXISTS votehead_id uuid;

DO $$
BEGIN
    -- voteheads is keyed by (tenant_id, id), so the mapping is tenant-scoped by
    -- construction and cannot point at another school's votehead.
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.fee_categories'::regclass
          AND conname = 'fee_categories_votehead_fkey'
    ) THEN
        ALTER TABLE public.fee_categories
            ADD CONSTRAINT fee_categories_votehead_fkey
            FOREIGN KEY (tenant_id, votehead_id)
            REFERENCES public.voteheads (tenant_id, id)
            ON DELETE SET NULL NOT VALID;
    END IF;
END $$;

DO $$
BEGIN
    ALTER TABLE public.fee_categories VALIDATE CONSTRAINT fee_categories_votehead_fkey;
EXCEPTION WHEN OTHERS THEN
    NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_fee_categories_votehead
    ON public.fee_categories (tenant_id, votehead_id)
    WHERE votehead_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payments_tenant_learner
    ON public.payments (tenant_id, learner_id, received_at DESC);

-- ----------------------------------------------------------------------------
-- 6. Read models: what each line still owes, and what each votehead holds
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_line_outstanding
    WITH (security_invoker = true) AS
SELECT l.tenant_id,
       l.line_id,
       l.invoice_id,
       l.line_amount,
       COALESCE(SUM(a.allocated_amount), 0)::numeric(12,2) AS allocated_amount,
       (l.line_amount - COALESCE(SUM(a.allocated_amount), 0))::numeric(12,2) AS outstanding
  FROM public.invoice_lines l
  LEFT JOIN public.payment_allocations a
         ON a.invoice_line_id = l.line_id
        AND a.tenant_id = l.tenant_id
 WHERE l.status <> 'CANCELLED'
 GROUP BY l.tenant_id, l.line_id, l.invoice_id, l.line_amount;

CREATE OR REPLACE VIEW public.v_votehead_available
    WITH (security_invoker = true) AS
SELECT a.tenant_id,
       a.votehead_id,
       COALESCE(SUM(a.allocated_amount), 0)::numeric(12,2) AS collected
  FROM public.payment_allocations a
 WHERE a.votehead_id IS NOT NULL
 GROUP BY a.tenant_id, a.votehead_id;

-- ----------------------------------------------------------------------------
-- 7. Allocation reconciliation: persisted proof of the money invariants
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.allocation_reconciliation_findings (
    finding_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id varchar(50) NOT NULL,
    run_id uuid NOT NULL,
    kind varchar(40) NOT NULL,
    subject_id uuid,
    learner_id uuid,
    expected numeric(12,2),
    actual numeric(12,2),
    delta numeric(12,2),
    detail text,
    detected_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT allocation_reconciliation_findings_unique
        UNIQUE (run_id, kind, subject_id)
);

CREATE INDEX IF NOT EXISTS idx_reconciliation_findings_tenant
    ON public.allocation_reconciliation_findings (tenant_id, detected_at DESC);

ALTER TABLE public.allocation_reconciliation_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.allocation_reconciliation_findings FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS allocation_reconciliation_findings_isolation
    ON public.allocation_reconciliation_findings;
CREATE POLICY allocation_reconciliation_findings_isolation
    ON public.allocation_reconciliation_findings
    USING (tenant_id = current_tenant_id())
    WITH CHECK (tenant_id = current_tenant_id());

DROP POLICY IF EXISTS platform_admin_bypass ON public.allocation_reconciliation_findings;
CREATE POLICY platform_admin_bypass ON public.allocation_reconciliation_findings
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

CREATE OR REPLACE VIEW public.v_allocation_reconciliation
    WITH (security_invoker = true) AS
WITH line_alloc AS (
    SELECT tenant_id, invoice_line_id, SUM(allocated_amount) AS allocated
      FROM public.payment_allocations
     WHERE invoice_line_id IS NOT NULL
     GROUP BY tenant_id, invoice_line_id
), inv_alloc AS (
    SELECT tenant_id,
           invoice_id,
           COALESCE(SUM(allocated_amount) FILTER (WHERE invoice_line_id IS NOT NULL), 0) AS line_allocated,
           COALESCE(SUM(allocated_amount) FILTER (WHERE invoice_line_id IS NULL), 0) AS invoice_allocated
      FROM public.payment_allocations
     GROUP BY tenant_id, invoice_id
), lines AS (
    SELECT tenant_id,
           invoice_id,
           COALESCE(SUM(line_amount) FILTER (WHERE status <> 'CANCELLED'), 0) AS line_total,
           COUNT(*) AS line_count
      FROM public.invoice_lines
     GROUP BY tenant_id, invoice_id
)
SELECT i.tenant_id,
       i.invoice_id,
       i.learner_id,
       i.status,
       i.total_amount,
       i.amount_paid,
       i.amount_outstanding,
       COALESCE(l.line_total, 0)::numeric(12,2) AS line_total,
       COALESCE(a.line_allocated, 0)::numeric(12,2) AS line_allocated,
       COALESCE(a.invoice_allocated, 0)::numeric(12,2) AS invoice_allocated,
       (COALESCE(l.line_total, 0) - COALESCE(a.line_allocated, 0))::numeric(12,2) AS line_outstanding,
       (i.total_amount - i.amount_paid)::numeric(12,2) AS expected_outstanding,
       CASE
           WHEN COALESCE(l.line_count, 0) = 0 THEN 'NO_LINES'
           WHEN COALESCE(a.invoice_allocated, 0) <> 0 THEN 'LEGACY_INVOICE_LEVEL'
           WHEN (COALESCE(l.line_total, 0) - COALESCE(a.line_allocated, 0)) <> i.amount_outstanding THEN 'LINE_MISMATCH'
           WHEN i.amount_paid <> COALESCE(a.line_allocated, 0) + COALESCE(a.invoice_allocated, 0) THEN 'PAID_MISMATCH'
           ELSE 'OK'
       END AS reconciliation_status
  FROM public.invoices i
  LEFT JOIN inv_alloc a ON a.tenant_id = i.tenant_id AND a.invoice_id = i.invoice_id
  LEFT JOIN lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.invoice_id;

CREATE OR REPLACE VIEW public.v_learner_prepayment
    WITH (security_invoker = true) AS
WITH credit AS (
    SELECT tenant_id,
           learner_id,
           COALESCE(SUM(amount) FILTER (WHERE status <> 'VOID'), 0) AS credit_created,
           COALESCE(SUM(applied_amount) FILTER (WHERE status <> 'VOID'), 0) AS credit_applied,
           COALESCE(SUM(amount - applied_amount) FILTER (WHERE status <> 'VOID'), 0) AS credit_outstanding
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

-- ----------------------------------------------------------------------------
-- 8. Let the reconciliation worker enumerate tenants under RLS
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS schools_worker_select ON public.schools;
CREATE POLICY schools_worker_select ON public.schools
    FOR SELECT
    USING (current_setting('app.worker', true) = 'on');

-- ----------------------------------------------------------------------------
-- 9. Grants for the application role, following the 0031 pattern
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'skulapp_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.allocation_reconciliation_findings TO skulapp_app;
    END IF;
END $$;
