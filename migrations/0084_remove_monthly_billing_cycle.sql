-- 0084_remove_monthly_billing_cycle.sql
-- Subscriptions are termly only. Remove the MONTHLY billing cycle from the
-- allowed set and move any remaining MONTHLY rows to TERM.

UPDATE subscriptions
   SET billing_cycle = 'TERM'
 WHERE billing_cycle = 'MONTHLY';

ALTER TABLE subscriptions ALTER COLUMN billing_cycle SET DEFAULT 'TERM';

ALTER TABLE subscriptions DROP CONSTRAINT IF EXISTS chk_subscriptions_billing_cycle;

ALTER TABLE subscriptions
    ADD CONSTRAINT chk_subscriptions_billing_cycle
    CHECK (billing_cycle IN ('TERM', 'YEARLY')) NOT VALID;

ALTER TABLE subscriptions VALIDATE CONSTRAINT chk_subscriptions_billing_cycle;

COMMENT ON COLUMN subscriptions.billing_cycle IS
'TERM (3 months) or YEARLY. Mark-paid extends ends_at by one cycle of this length.';