-- 0092_staff_status_column_fix.sql
--
-- Migration 0088 originally reused staff_profiles.employment_status for the
-- ACTIVE/SUSPENDED/LEFT staff status. That column already belonged to the staff
-- load register (TSC/BOM, migration 0068), so the new constraint rejected valid
-- TSC/BOM rows and broke the load register.
--
-- Give the ACTIVE/SUSPENDED/LEFT state its own column, staff_status, and
-- restore employment_status to TSC/BOM. Safe on both fresh and already-migrated
-- databases.

ALTER TABLE public.staff_profiles
    ADD COLUMN IF NOT EXISTS staff_status character varying(20) NOT NULL DEFAULT 'ACTIVE';

-- Carry over any status written under the old meaning before restoring values.
UPDATE public.staff_profiles
   SET staff_status = employment_status
 WHERE employment_status IN ('ACTIVE', 'SUSPENDED', 'LEFT');

UPDATE public.staff_profiles
   SET employment_status = 'TSC'
 WHERE employment_status NOT IN ('TSC', 'BOM');

ALTER TABLE public.staff_profiles
    DROP CONSTRAINT IF EXISTS staff_profiles_employment_status_chk;

ALTER TABLE public.staff_profiles
    DROP CONSTRAINT IF EXISTS staff_profiles_staff_status_chk;

ALTER TABLE public.staff_profiles
    ADD CONSTRAINT staff_profiles_employment_status_chk
    CHECK (employment_status IN ('TSC', 'BOM'));

ALTER TABLE public.staff_profiles
    ADD CONSTRAINT staff_profiles_staff_status_chk
    CHECK (staff_status IN ('ACTIVE', 'SUSPENDED', 'LEFT'));

ALTER TABLE public.staff_profiles
    ALTER COLUMN employment_status SET DEFAULT 'TSC';
