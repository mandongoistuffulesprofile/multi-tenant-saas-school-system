-- Purge all non-platform schools so the platform console starts clean.
-- Run as a superuser (e.g. psql -U postgres -d termly) AFTER taking a backup.
-- This disables the append-only trigger on audit_events for the duration of
-- the transaction, then re-enables it.

BEGIN;

-- Allow deleting audit rows for this transaction only.
ALTER TABLE public.audit_events DISABLE TRIGGER audit_events_immutable;

-- Remove every school that is not the platform's own internal tenant.
-- All tenant tables reference schools(tenant_id) ON DELETE CASCADE, so
-- learners, memberships, subscriptions, finance rows, etc. are removed too.
DELETE FROM public.schools
 WHERE tenant_id NOT IN ('platform', 'platform-ops', '00000000-0000-0000-0000-000000000001');

-- Re-enable the append-only trigger.
ALTER TABLE public.audit_events ENABLE TRIGGER audit_events_immutable;

COMMIT;
