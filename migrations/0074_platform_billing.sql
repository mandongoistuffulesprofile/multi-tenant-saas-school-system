-- 0074_platform_billing.sql — the platform's own billing fields.
--
-- The platform could never invoice or collect its own fees: subscriptions had a
-- status and an ends_at but no billing cycle, and platform_invoices had no way
-- to record that a reminder had been sent. A school's billing page and the
-- platform console both need these.

ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS billing_cycle VARCHAR(10) NOT NULL DEFAULT 'MONTHLY';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_subscriptions_billing_cycle'
    ) THEN
        ALTER TABLE subscriptions
            ADD CONSTRAINT chk_subscriptions_billing_cycle
            CHECK (billing_cycle IN ('MONTHLY', 'YEARLY')) NOT VALID;
        ALTER TABLE subscriptions VALIDATE CONSTRAINT chk_subscriptions_billing_cycle;
    END IF;
END $$;

ALTER TABLE platform_invoices ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMPTZ;

-- The overdue-reminder query reads unpaid invoices by due date.
CREATE INDEX IF NOT EXISTS idx_platform_invoices_due
    ON platform_invoices (tenant_id, due_date)
    WHERE status <> 'PAID';

CREATE INDEX IF NOT EXISTS idx_platform_invoices_tenant
    ON platform_invoices (tenant_id, issue_date);

COMMENT ON COLUMN subscriptions.billing_cycle IS
'MONTHLY or YEARLY. Mark-paid extends ends_at by one cycle of this length.';
COMMENT ON COLUMN platform_invoices.reminder_sent_at IS
'When the last overdue reminder email went out for this invoice. Reminders are held for 7 days.';
