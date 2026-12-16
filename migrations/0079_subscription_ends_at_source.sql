-- 0079_subscription_ends_at_source.sql
--
-- Records where a subscription's current end date came from so an operator can
-- see what the expiry job did without reading logs: an activation
-- (ACTIVATION), a payment renewal (RENEWAL), or the first period (INITIAL).
--
-- Existing rows are labelled only when the origin is clear. Rows that do not
-- match either rule stay NULL ("not recorded") rather than guessing.

ALTER TABLE public.subscriptions
    ADD COLUMN IF NOT EXISTS ends_at_source VARCHAR(20);

COMMENT ON COLUMN public.subscriptions.ends_at_source IS
    'Where the current ends_at came from: INITIAL, ACTIVATION or RENEWAL. NULL means not recorded.';

-- A plan activated and dated from the activation instant.
UPDATE public.subscriptions
   SET ends_at_source = 'ACTIVATION'
 WHERE ends_at_source IS NULL
   AND ends_at IS NOT NULL
   AND activated_at IS NOT NULL
   AND ends_at = activated_at + CASE WHEN billing_cycle = 'YEARLY' THEN interval '12 months' ELSE interval '1 month' END;

-- A school with a paid invoice credited to its subscription.
UPDATE public.subscriptions s
   SET ends_at_source = 'RENEWAL'
 WHERE s.ends_at_source IS NULL
   AND s.ends_at IS NOT NULL
   AND EXISTS (
       SELECT 1
         FROM public.platform_invoices pi
        WHERE pi.tenant_id = s.tenant_id
          AND pi.renewal_applied_at IS NOT NULL
   );
