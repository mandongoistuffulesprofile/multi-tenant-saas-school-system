-- Migration 0108: platform purge of all non-platform schools
--
-- Adds a SECURITY DEFINER function that platform operators can call to remove
-- every non-platform school, including audit rows and exclusive user accounts.
-- The app role cannot disable the append-only / immutability triggers on several
-- tables directly, so the work runs as the function owner (the migration role),
-- which can. Trigger disabling is scoped to this transaction and rolls back if
-- the purge fails.

CREATE OR REPLACE FUNCTION public.purge_non_platform_tenants()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_count integer;
    v_pending text[];
    v_next text[];
    v_t text;
    v_progress boolean;
    v_errors text[] := ARRAY[]::text[];
    v_exclusive_users text[] := ARRAY[]::text[];
    v_uid text;
BEGIN
    -- Disable the append-only / immutability triggers for the duration of this
    -- transaction so audit and financial history can be removed on a clean slate.
    ALTER TABLE public.audit_events DISABLE TRIGGER audit_events_immutable;
    ALTER TABLE public.issued_documents DISABLE TRIGGER issued_documents_immutable;
    ALTER TABLE public.national_assessment_results DISABLE TRIGGER trg_national_assessment_results_append_only;
    ALTER TABLE public.payment_ledger DISABLE TRIGGER trg_prevent_ledger_mutation;
    ALTER TABLE public.report_card_revisions DISABLE TRIGGER trg_report_card_revisions_immutable;
    ALTER TABLE public.state_transition_logs DISABLE TRIGGER trg_prevent_transition_log_mutation;

    -- Capture user accounts that belong exclusively to the purged schools,
    -- before tenant_memberships rows are removed. Platform admins are kept.
    SELECT array_agg(DISTINCT tm.user_id::text) INTO v_exclusive_users
      FROM tenant_memberships tm
     WHERE tm.tenant_id IN (SELECT tenant_id FROM public.schools WHERE subdomain NOT IN ('platform-ops','platform'))
       AND tm.role NOT IN ('SAAS_ADMIN', 'SUPER_ADMIN')
       AND NOT EXISTS (
             SELECT 1 FROM tenant_memberships other
              WHERE other.user_id = tm.user_id
                AND other.tenant_id NOT IN (SELECT tenant_id FROM public.schools WHERE subdomain NOT IN ('platform-ops','platform'))
           );
    v_exclusive_users := COALESCE(v_exclusive_users, ARRAY[]::text[]);

    -- Collect every tenant-scoped base table except schools and audit_events.
    SELECT array_agg(c.table_name ORDER BY c.table_name) INTO v_pending
      FROM information_schema.columns c
      JOIN information_schema.tables t
        ON t.table_schema = c.table_schema AND t.table_name = c.table_name
     WHERE c.table_schema = 'public'
       AND t.table_type = 'BASE TABLE'
       AND c.column_name = 'tenant_id'
       AND c.table_name NOT IN ('schools')
       AND c.table_name NOT LIKE 'audit_events%';
    v_pending := COALESCE(v_pending, ARRAY[]::text[]);

    -- Delete tenant-scoped rows for every non-platform school, retrying in
    -- passes so foreign-key ordering (and ON DELETE SET NULL side effects such
    -- as payment_allocations) resolves without aborting. Any table that still
    -- fails after all passes is recorded and raised as one exception so the
    -- transaction aborts and rolls back cleanly.
    LOOP
        v_progress := false;
        v_next := ARRAY[]::text[];
        FOREACH v_t IN ARRAY v_pending LOOP
            BEGIN
                EXECUTE format(
                    'DELETE FROM public.%I WHERE tenant_id IN (SELECT tenant_id FROM public.schools WHERE subdomain NOT IN (''platform-ops'',''platform''))',
                    v_t);
                v_progress := true;
            EXCEPTION WHEN OTHERS THEN
                v_next := v_next || v_t;
                v_errors := v_errors || (v_t || ': ' || SQLERRM);
            END;
        END LOOP;
        v_pending := v_next;
        EXIT WHEN array_length(v_pending, 1) IS NULL OR NOT v_progress;
    END LOOP;

    IF array_length(v_pending, 1) IS NOT NULL THEN
        RAISE EXCEPTION 'purge_non_platform_tenants failed for tables: %',
            array_to_string(v_errors, '; ');
    END IF;

    -- Delete audit rows for the same schools.
    DELETE FROM public.audit_events
     WHERE tenant_id IN (SELECT tenant_id FROM public.schools WHERE subdomain NOT IN ('platform-ops','platform'));

    -- Count and delete the schools themselves.
    SELECT count(*) INTO v_count
      FROM public.schools
     WHERE subdomain NOT IN ('platform-ops','platform');
    DELETE FROM public.schools
     WHERE subdomain NOT IN ('platform-ops','platform');

    -- Delete user accounts that belong exclusively to the purged schools, so no
    -- orphaned logins remain. Users with memberships in kept schools, or whose
    -- deletion fails, are retained.
    FOREACH v_uid IN ARRAY v_exclusive_users LOOP
        IF EXISTS (SELECT 1 FROM public.tenant_memberships WHERE user_id::text = v_uid) THEN
            CONTINUE;
        END IF;
        BEGIN
            DELETE FROM public.users WHERE user_id::text = v_uid;
        EXCEPTION WHEN OTHERS THEN
            -- retain the account if deletion fails
            NULL;
        END;
    END LOOP;

    -- Re-enable the append-only / immutability triggers.
    ALTER TABLE public.audit_events ENABLE TRIGGER audit_events_immutable;
    ALTER TABLE public.issued_documents ENABLE TRIGGER issued_documents_immutable;
    ALTER TABLE public.national_assessment_results ENABLE TRIGGER trg_national_assessment_results_append_only;
    ALTER TABLE public.payment_ledger ENABLE TRIGGER trg_prevent_ledger_mutation;
    ALTER TABLE public.report_card_revisions ENABLE TRIGGER trg_report_card_revisions_immutable;
    ALTER TABLE public.state_transition_logs ENABLE TRIGGER trg_prevent_transition_log_mutation;

    RETURN v_count;
END;
$$;

-- Only executable roles get access; PUBLIC is revoked.
REVOKE ALL ON FUNCTION public.purge_non_platform_tenants() FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'skulapp_app') THEN
        GRANT EXECUTE ON FUNCTION public.purge_non_platform_tenants() TO skulapp_app;
    END IF;
END $$;
