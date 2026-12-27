-- 0088_staff_compensation_profiles.sql
--
-- Phase-0 staff pay foundation. Everything is additive and idempotent:
--
--   1. staff_profiles gains the person's name and a staff status (ACTIVE,
--      SUSPENDED, LEFT). The existing employment_status column stays TSC/BOM
--      for the staff load register.
--   2. staff_compensation_profiles records what the school owes a staff member:
--      TSC, BOM or SUPPORT, plus the agreed monthly wage. The database refuses
--      a non-zero wage for TSC teachers (paid by the commission) and refuses a
--      BOM profile without a portal membership. SUPPORT staff (cook, driver,
--      guard) may be payee-only with no login. Bank details keep only the last
--      four digits plus an internal reference.

ALTER TABLE public.staff_profiles
    ADD COLUMN IF NOT EXISTS first_name character varying(100),
    ADD COLUMN IF NOT EXISTS last_name character varying(100),
    ADD COLUMN IF NOT EXISTS staff_status character varying(20) NOT NULL DEFAULT 'ACTIVE';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.staff_profiles'::regclass
          AND conname = 'staff_profiles_staff_status_chk'
    ) THEN
        ALTER TABLE public.staff_profiles
            ADD CONSTRAINT staff_profiles_staff_status_chk
            CHECK (staff_status IN ('ACTIVE', 'SUSPENDED', 'LEFT')) NOT VALID;
    END IF;
END $$;

ALTER TABLE public.staff_profiles VALIDATE CONSTRAINT staff_profiles_staff_status_chk;

CREATE TABLE IF NOT EXISTS public.staff_compensation_profiles (
    compensation_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id character varying(50) NOT NULL,
    membership_id uuid REFERENCES public.tenant_memberships (membership_id) ON DELETE SET NULL,
    staff_profile_id uuid REFERENCES public.staff_profiles (profile_id) ON DELETE SET NULL,
    payee_name character varying(150) NOT NULL,
    phone_number character varying(20),
    national_id_last4 character varying(4),
    employment_type character varying(20) NOT NULL,
    monthly_wage numeric(12,2) NOT NULL DEFAULT 0,
    currency character varying(3) NOT NULL DEFAULT 'KES',
    effective_from date,
    effective_to date,
    bank_name character varying(100),
    bank_account_last4 character varying(4),
    bank_reference character varying(100),
    is_active boolean NOT NULL DEFAULT true,
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT staff_compensation_employment_type_chk
        CHECK (employment_type IN ('TSC', 'BOM', 'SUPPORT')),
    CONSTRAINT staff_compensation_tsc_no_wage_chk
        CHECK (employment_type <> 'TSC' OR monthly_wage = 0),
    CONSTRAINT staff_compensation_wage_non_negative_chk
        CHECK (monthly_wage >= 0),
    CONSTRAINT staff_compensation_membership_required_chk
        CHECK (membership_id IS NOT NULL OR employment_type = 'SUPPORT'),
    CONSTRAINT staff_compensation_last4_chk
        CHECK (bank_account_last4 IS NULL OR bank_account_last4 ~ '^[0-9]{4}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_compensation_tenant_membership
    ON public.staff_compensation_profiles (tenant_id, membership_id)
    WHERE membership_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_staff_compensation_tenant_active
    ON public.staff_compensation_profiles (tenant_id, employment_type, is_active);

ALTER TABLE public.staff_compensation_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_compensation_profiles FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS staff_compensation_profiles_isolation ON public.staff_compensation_profiles;
CREATE POLICY staff_compensation_profiles_isolation
    ON public.staff_compensation_profiles
    USING (tenant_id = current_tenant_id())
    WITH CHECK (tenant_id = current_tenant_id());

DROP POLICY IF EXISTS platform_admin_bypass ON public.staff_compensation_profiles;
CREATE POLICY platform_admin_bypass ON public.staff_compensation_profiles
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'skulapp_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.staff_compensation_profiles TO skulapp_app;
    END IF;
END $$;
