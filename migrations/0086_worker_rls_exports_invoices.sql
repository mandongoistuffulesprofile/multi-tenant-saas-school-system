-- 0086_worker_rls_exports_invoices.sql — let the export and invoice workers
-- cross tenants, the same way the outbox worker already can.
--
-- migrations/0009_force_rls.sql enables and forces RLS on every table with a
-- tenant_id column, and 0037 created the standard tenant_isolation policy on
-- each of them. That policy only compares tenant_id with
-- app.current_tenant_id(), with no worker escape hatch. A background worker
-- has no tenant to set: it must find whichever school's export is next in the
-- queue, or whichever school's subscription is next to bill.
--
-- Without this clause:
--   * the export worker's claim query matches nothing, so the queue never
--     drains and every export stays PENDING (the original bug, in a new place);
--   * the invoice worker's subscription read returns no rows, so no invoice is
--     ever issued.
--
-- The clause mirrors outbox_isolation from 0002: a session that has executed
-- SET LOCAL app.worker = 'on' sees all tenants. set_config is
-- transaction-local, so the flag cannot leak onto a pooled connection that is
-- later used for a request.

DROP POLICY IF EXISTS tenant_isolation ON public.exports;
CREATE POLICY tenant_isolation ON public.exports
    FOR ALL
    USING (current_setting('app.worker', true) = 'on' OR tenant_id = current_tenant_id())
    WITH CHECK (current_setting('app.worker', true) = 'on' OR tenant_id = current_tenant_id());

DROP POLICY IF EXISTS tenant_isolation ON public.platform_invoices;
CREATE POLICY tenant_isolation ON public.platform_invoices
    FOR ALL
    USING (current_setting('app.worker', true) = 'on' OR tenant_id = current_tenant_id())
    WITH CHECK (current_setting('app.worker', true) = 'on' OR tenant_id = current_tenant_id());
