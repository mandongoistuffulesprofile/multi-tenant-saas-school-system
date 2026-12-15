-- 0075_subscription_reminders.sql — record which subscription period was reminded.
--
-- The subscription worker now emails school administrators before and after a
-- subscription ends. Each column stores the ends_at value the reminder was sent
-- for, so a renewal (a new ends_at) arms a fresh reminder while a repeated sweep
-- of the same period sends nothing.

ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS reminder_before_for TIMESTAMPTZ;
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS reminder_after_for TIMESTAMPTZ;

COMMENT ON COLUMN subscriptions.reminder_before_for IS
'ends_at value for which the pre-expiry reminder email was sent.';
COMMENT ON COLUMN subscriptions.reminder_after_for IS
'ends_at value for which the post-expiry reminder email was sent.';
