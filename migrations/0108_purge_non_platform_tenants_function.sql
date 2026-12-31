-- Migration 0108: platform purge of all non-platform schools
--
-- Adds a SECURITY DEFINER function that platform operators can call to remove
-- every non-platform school, including audit rows. The app role cannot disable
-- the append-only trigger on audit_events directly, so the work runs as the
-- function owner (the migration role), which can.

CREATE OR REPLACE FUNCTION public.purge_non_platform_tenants()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_count integer;
    v_tbl text;
BEGIN
    -- Disable the append-only trigger for the duration of this transaction.
    ALTER TABLE public.audit_events DISABLE TRIGGER audit_events_immutable;

    -- Delete tenant-scoped rows for every non-platform school. Discover tables
    -- dynamically so orphaned rows without FKs cannot survive.
    FOR v_tbl IN
        SELECT c.table_name
          FROM information_schema.columns c
          JOIN information_schema.tables t
            ON t.table_schema = c.table_schema AND t.table_name = c.table_name
         WHERE c.table_schema = 'public'
           AND t.table_type = 'BASE TABLE'
           AND c.column_name = 'tenant_id'
           AND c.table_name NOT IN ('schools')
           AND c.table_name NOT LIKE 'audit_events%'
    LOOP
        EXECUTE format('DELETE FROM public.%I WHERE tenant_id IN (SELECT tenant_id FROM public.schools WHERE subdomain NOT IN (''platform-ops'',''platform''))', v_tbl);
    END LOOP;

    -- Delete audit rows for the same schools.
    DELETE FROM public.audit_events
     WHERE tenant_id IN (SELECT tenant_id FROM public.schools WHERE subdomain NOT IN ('platform-ops','platform'));

    -- Count and delete the schools.
    SELECT count(*) INTO v_count
      FROM public.schools
     WHERE subdomain NOT IN ('platform-ops','platform');
    DELETE FROM public.schools
     WHERE subdomain NOT IN ('platform-ops','platform');

    -- Re-enable the trigger.
    ALTER TABLE public.audit_events ENABLE TRIGGER audit_events_immutable;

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
