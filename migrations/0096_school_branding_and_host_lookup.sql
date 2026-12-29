-- 0096_school_branding_and_host_lookup.sql
-- One primary brand colour per school plus logo in the public host lookup.
-- The app rejects pale colours (< 4.5:1 contrast with white); the database
-- check keeps malformed values out as a second line of defence.

ALTER TABLE public.schools
    ADD COLUMN IF NOT EXISTS primary_color varchar(7) NOT NULL DEFAULT '#16283A';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'schools_primary_color_hex'
           AND conrelid = 'public.schools'::regclass
    ) THEN
        ALTER TABLE public.schools
            ADD CONSTRAINT schools_primary_color_hex
            CHECK (primary_color ~ '^#[0-9A-Fa-f]{6}$');
    END IF;
END $$;

DROP FUNCTION IF EXISTS public.public_school_by_subdomain(text);
DROP FUNCTION IF EXISTS public.public_school_by_tenant_id(text);

CREATE FUNCTION public.public_school_by_subdomain(p_subdomain text)
RETURNS TABLE (tenant_id text, school_name text, subdomain text, status text, primary_color text, logo_ref text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT s.tenant_id::text,
           s.school_name::text,
           COALESCE(s.subdomain, '')::text,
           s.status::text,
           COALESCE(NULLIF(s.primary_color, ''), '#16283A')::text,
           COALESCE(s.logo_ref, '')::text
      FROM public.schools s
     WHERE LOWER(COALESCE(s.subdomain, '')) = LOWER(BTRIM(COALESCE(p_subdomain, '')))
     ORDER BY s.created_at
     LIMIT 1
$$;

CREATE FUNCTION public.public_school_by_tenant_id(p_tenant_id text)
RETURNS TABLE (tenant_id text, school_name text, subdomain text, status text, primary_color text, logo_ref text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT s.tenant_id::text,
           s.school_name::text,
           COALESCE(s.subdomain, '')::text,
           s.status::text,
           COALESCE(NULLIF(s.primary_color, ''), '#16283A')::text,
           COALESCE(s.logo_ref, '')::text
      FROM public.schools s
     WHERE s.tenant_id::text = BTRIM(COALESCE(p_tenant_id, ''))
     LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.public_school_by_subdomain(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.public_school_by_tenant_id(text) FROM PUBLIC;

DO $$
BEGIN
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.public_school_by_subdomain(text) TO %I', current_user);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.public_school_by_tenant_id(text) TO %I', current_user);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'skulapp_app') THEN
        GRANT EXECUTE ON FUNCTION public.public_school_by_subdomain(text) TO skulapp_app;
        GRANT EXECUTE ON FUNCTION public.public_school_by_tenant_id(text) TO skulapp_app;
    END IF;
END $$;
