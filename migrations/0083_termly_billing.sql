-- 0083_termly_billing.sql
-- Schools pay per term, not per month. Replace the MONTHLY billing cycle with
-- TERM (one school term = 3 months) and add a term price to plans.

ALTER TABLE plans ADD COLUMN IF NOT EXISTS price_termly NUMERIC(10, 2) NOT NULL DEFAULT 0;

-- Existing plans: set a term price from the monthly price (3 months) when the
-- term price has not been set yet.
UPDATE plans
   SET price_termly = ROUND(price_monthly * 3, 2)
 WHERE (price_termly IS NULL OR price_termly = 0)
   AND price_monthly > 0;

-- Replace the cycle check constraint first so TERM is allowed.
ALTER TABLE subscriptions DROP CONSTRAINT IF EXISTS chk_subscriptions_billing_cycle;

-- Move existing subscriptions from MONTHLY to TERM.
ALTER TABLE subscriptions ALTER COLUMN billing_cycle SET DEFAULT 'TERM';
UPDATE subscriptions SET billing_cycle = 'TERM' WHERE billing_cycle = 'MONTHLY';

ALTER TABLE subscriptions
    ADD CONSTRAINT chk_subscriptions_billing_cycle
    CHECK (billing_cycle IN ('MONTHLY', 'TERM', 'YEARLY')) NOT VALID;
ALTER TABLE subscriptions VALIDATE CONSTRAINT chk_subscriptions_billing_cycle;

COMMENT ON COLUMN subscriptions.billing_cycle IS
'TERM (3 months) or YEARLY. Mark-paid extends ends_at by one cycle of this length.';
COMMENT ON COLUMN plans.price_termly IS
'Price for one school term (3 months). Used when billing_cycle is TERM.';
