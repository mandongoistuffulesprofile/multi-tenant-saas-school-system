-- 0076_subscription_activation.sql — record when a plan was activated.
--
-- Activating a plan used to leave ends_at alone. A school reactivated in the
-- console with an old end date was marched straight back to PAST_DUE, and a
-- subscription created without a date kept none until the sweep guessed one
-- from started_at. The platform also had to depend on an operator clicking
-- Mark paid before a due date was right.
--
-- activated_at marks the moment a plan became ACTIVE. The subscription sweep
-- then sets ends_at to that moment plus one billing cycle, so a fresh
-- activation always has a correct due date without an operator action. A row
-- is only repaired while ends_at is missing or older than the activation, so a
-- paid renewal is never overwritten.

ALTER TABLE public.subscriptions
    ADD COLUMN IF NOT EXISTS activated_at TIMESTAMP WITH TIME ZONE;

COMMENT ON COLUMN public.subscriptions.activated_at IS
    'When the plan became ACTIVE. The sweep sets ends_at = activated_at + one billing cycle while ends_at is missing or older than this.';

-- Existing rows that never had an end date are handled by the sweep rule that
-- already reads started_at, so nothing is backfilled here.
