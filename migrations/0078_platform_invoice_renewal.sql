-- 0078_platform_invoice_renewal.sql
--
-- Lets the subscription sweep renew a school when a platform invoice is paid.
--
-- Before this, ends_at moved only when an operator clicked Mark paid on the
-- subscription, so money recorded on an invoice did not reach the expiry job
-- and a paid school could still lapse. renewal_applied_at records the invoice
-- as already credited to the subscription, so a sweep never adds the same paid
-- invoice twice.

ALTER TABLE public.platform_invoices
    ADD COLUMN IF NOT EXISTS renewal_applied_at timestamp with time zone;

COMMENT ON COLUMN public.platform_invoices.renewal_applied_at IS
'When this paid invoice was applied to the school subscription. NULL on a PAID invoice means the sweep still has to renew it.';

CREATE INDEX IF NOT EXISTS idx_platform_invoices_renewal_due
    ON public.platform_invoices (COALESCE(paid_at, updated_at, created_at))
    WHERE status = 'PAID' AND renewal_applied_at IS NULL;

-- Historical PAID invoices were already credited by Mark paid, which moved
-- ends_at itself. Mark them applied so the first sweep after this migration
-- does not extend those schools a second time.
UPDATE public.platform_invoices
   SET renewal_applied_at = COALESCE(paid_at, updated_at, created_at)
 WHERE status = 'PAID'
   AND renewal_applied_at IS NULL;
