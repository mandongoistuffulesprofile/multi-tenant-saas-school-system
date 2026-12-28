-- 0094_public_school_lookup.sql
--
-- Sign-in on a school address must say "School not found" when the host has no
-- school, and the SPA checks the address before it shows the login form.
-- schools is FORCE-RLS protected and the caller has no session yet, so expose
-- only the public fields through definer functions.

CREATE OR REPLACE FUNCTION public.public_school_by_subdomain(p_subdomain text)
RETURNS TABLE (tenant_id text, school_name text, subdomain text, status text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT s.tenant_id::text,
           s.school_name::text,
           COALESCE(s.subdomain, '')::text,
           s.status::text
      FROM public.schools s
     WHERE LOWER(COALESCE(s.subdomain, '')) = LOWER(BTRIM(COALESCE(p_subdomain, '')))
     ORDER BY s.created_at
     LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.public_school_by_tenant_id(p_tenant_id text)
RETURNS TABLE (tenant_id text, school_name text, subdomain text, status text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT s.tenant_id::text,
           s.school_name::text,
           COALESCE(s.subdomain, '')::text,
           s.status::text
      FROM public.schools s
     WHERE s.tenant_id::text = BTRIM(COALESCE(p_tenant_id, ''))
     LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.public_school_by_subdomain(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.public_school_by_tenant_id(text) FROM PUBLIC;

DO $$
BEGIN
    EXECUTE format(
        'GRANT EXECUTE ON FUNCTION public.public_school_by_subdomain(text) TO %I',
        current_user);
    EXECUTE format(
        'GRANT EXECUTE ON FUNCTION public.public_school_by_tenant_id(text) TO %I',
        current_user);

    -- Production compose runs the migrator and the API as the same role, but
    -- keep an explicit grant for the documented production role.
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'skulapp_app') THEN
        GRANT EXECUTE ON FUNCTION public.public_school_by_subdomain(text) TO skulapp_app;
        GRANT EXECUTE ON FUNCTION public.public_school_by_tenant_id(text) TO skulapp_app;
    END IF;
END $$;
