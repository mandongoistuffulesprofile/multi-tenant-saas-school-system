-- 0066_platform_admin_bypass_on_new_tables.sql — restore bypass parity on the
-- tables added after 0062.
--
-- cmd/rlscheck requires three things of every table with a tenant_id column:
-- RLS enabled, RLS forced, and both a tenant_isolation and a
-- platform_admin_bypass policy. The sealing tables from 0065 and the cashbook
-- table from 0063 shipped with only the tenant policy, so the check failed with
-- "no platform_admin_bypass policy" on:
--
--   issued_documents, issued_document_transitions, sealed_document_requests,
--   signatory_assets, school_bank_accounts
--
-- The bypass is the same one every other tenant table carries (0028, 0030,
-- 0035, 0049, 0057, 0060): platform staff connecting with
-- app.current_user_role set to SAAS_ADMIN or SUPER_ADMIN read across tenants;
-- every other role stays inside its own tenant through tenant_isolation.

DROP POLICY IF EXISTS platform_admin_bypass ON public.issued_documents;
CREATE POLICY platform_admin_bypass ON public.issued_documents
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

DROP POLICY IF EXISTS platform_admin_bypass ON public.issued_document_transitions;
CREATE POLICY platform_admin_bypass ON public.issued_document_transitions
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

DROP POLICY IF EXISTS platform_admin_bypass ON public.sealed_document_requests;
CREATE POLICY platform_admin_bypass ON public.sealed_document_requests
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

DROP POLICY IF EXISTS platform_admin_bypass ON public.signatory_assets;
CREATE POLICY platform_admin_bypass ON public.signatory_assets
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

DROP POLICY IF EXISTS platform_admin_bypass ON public.school_bank_accounts;
CREATE POLICY platform_admin_bypass ON public.school_bank_accounts
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));
