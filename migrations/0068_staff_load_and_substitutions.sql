-- 0068_staff_load_and_substitutions.sql — the Kenyan staff load register.
--
-- Kenyan primary and junior schools run a hybrid workforce: TSC teachers paid by
-- the national Teachers Service Commission, and BOM teachers on local Board of
-- Management contracts. The Ministry cap is 28-30 lessons a week per teacher, and
-- when a teacher reports sick the deputy head has to find a qualified colleague
-- who is free in that period — today, off a chalkboard in the staffroom.
--
-- Three tables make that a register instead of a chalkboard:
--
--   timetable_slots          who teaches which class, subject and period
--   staff_absences           a teacher's absence for one day, with a reason
--   substitution_assignments the cover decision, one per slot per absence
--
-- The employment split and the weekly cap live on staff_profiles, next to the TSC
-- number the school already records.

ALTER TABLE public.staff_profiles
    ADD COLUMN IF NOT EXISTS employment_status varchar(16) NOT NULL DEFAULT 'TSC'
        CHECK (employment_status IN ('TSC', 'BOM')),
    ADD COLUMN IF NOT EXISTS weekly_lesson_cap integer NOT NULL DEFAULT 30
        CHECK (weekly_lesson_cap BETWEEN 1 AND 60);

COMMENT ON COLUMN public.staff_profiles.employment_status IS
'TSC = national Teachers Service Commission payroll; BOM = Board of Management contract.';
COMMENT ON COLUMN public.staff_profiles.weekly_lesson_cap IS
'Lessons a week this teacher may carry before the register flags burnout risk. Ministry guidance is 28-30.';

-- One row per lesson on the weekly timetable. day_of_week follows ISO: 1 = Monday.
CREATE TABLE IF NOT EXISTS public.timetable_slots (
    slot_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id character varying(50) NOT NULL REFERENCES public.schools (tenant_id) ON DELETE CASCADE,
    academic_year_id uuid NOT NULL REFERENCES public.academic_years (year_id) ON DELETE CASCADE,
    class_group_id uuid NOT NULL REFERENCES public.class_groups (class_group_id) ON DELETE CASCADE,
    staff_membership_id uuid NOT NULL REFERENCES public.tenant_memberships (membership_id) ON DELETE CASCADE,
    subject_id character varying(50) NOT NULL,
    day_of_week smallint NOT NULL CHECK (day_of_week BETWEEN 1 AND 5),
    period_number smallint NOT NULL CHECK (period_number BETWEEN 1 AND 12),
    room character varying(50) NOT NULL DEFAULT '',
    created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- A class sits one lesson per period, and a teacher stands in one place per
    -- period. Both are enforced by the database, not by the form.
    CONSTRAINT uq_timetable_slots_class_period UNIQUE (tenant_id, academic_year_id, class_group_id, day_of_week, period_number),
    CONSTRAINT uq_timetable_slots_teacher_period UNIQUE (tenant_id, academic_year_id, staff_membership_id, day_of_week, period_number)
);

CREATE INDEX IF NOT EXISTS idx_timetable_slots_staff
    ON public.timetable_slots (tenant_id, staff_membership_id, academic_year_id);
CREATE INDEX IF NOT EXISTS idx_timetable_slots_class
    ON public.timetable_slots (tenant_id, class_group_id, day_of_week, period_number);

CREATE TABLE IF NOT EXISTS public.staff_absences (
    absence_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id character varying(50) NOT NULL REFERENCES public.schools (tenant_id) ON DELETE CASCADE,
    staff_membership_id uuid NOT NULL REFERENCES public.tenant_memberships (membership_id) ON DELETE CASCADE,
    absence_date date NOT NULL,
    reason character varying(200) NOT NULL DEFAULT '',
    recorded_by uuid REFERENCES public.users (user_id),
    created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- One absence row per teacher per day: pressing "Absent" twice is the same
    -- absence, not two of them.
    CONSTRAINT uq_staff_absences_day UNIQUE (tenant_id, staff_membership_id, absence_date)
);

CREATE INDEX IF NOT EXISTS idx_staff_absences_date
    ON public.staff_absences (tenant_id, absence_date);

CREATE TABLE IF NOT EXISTS public.substitution_assignments (
    substitution_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id character varying(50) NOT NULL REFERENCES public.schools (tenant_id) ON DELETE CASCADE,
    absence_id uuid NOT NULL REFERENCES public.staff_absences (absence_id) ON DELETE CASCADE,
    slot_id uuid NOT NULL REFERENCES public.timetable_slots (slot_id) ON DELETE CASCADE,
    covering_membership_id uuid NOT NULL REFERENCES public.tenant_memberships (membership_id) ON DELETE CASCADE,
    room character varying(50) NOT NULL DEFAULT '',
    status character varying(16) NOT NULL DEFAULT 'ASSIGNED'
        CHECK (status IN ('ASSIGNED', 'COVERED', 'DECLINED')),
    sms_sent boolean NOT NULL DEFAULT false,
    created_by uuid REFERENCES public.users (user_id),
    created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- A covered slot has exactly one cover teacher.
    CONSTRAINT uq_substitution_assignments_slot UNIQUE (tenant_id, absence_id, slot_id)
);

CREATE INDEX IF NOT EXISTS idx_substitution_assignments_teacher
    ON public.substitution_assignments (tenant_id, covering_membership_id, created_at DESC);

-- Tenant isolation for the three new tables, in the same shape as 0060: forced
-- RLS so the owning role is subject to it too, a tenant policy for ordinary
-- staff, and the platform bypass every other tenant table carries.
ALTER TABLE public.timetable_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.timetable_slots FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.timetable_slots;
CREATE POLICY tenant_isolation ON public.timetable_slots
    USING (tenant_id = public.current_tenant_id())
    WITH CHECK (tenant_id = public.current_tenant_id());
DROP POLICY IF EXISTS platform_admin_bypass ON public.timetable_slots;
CREATE POLICY platform_admin_bypass ON public.timetable_slots
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

ALTER TABLE public.staff_absences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_absences FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.staff_absences;
CREATE POLICY tenant_isolation ON public.staff_absences
    USING (tenant_id = public.current_tenant_id())
    WITH CHECK (tenant_id = public.current_tenant_id());
DROP POLICY IF EXISTS platform_admin_bypass ON public.staff_absences;
CREATE POLICY platform_admin_bypass ON public.staff_absences
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

ALTER TABLE public.substitution_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.substitution_assignments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.substitution_assignments;
CREATE POLICY tenant_isolation ON public.substitution_assignments
    USING (tenant_id = public.current_tenant_id())
    WITH CHECK (tenant_id = public.current_tenant_id());
DROP POLICY IF EXISTS platform_admin_bypass ON public.substitution_assignments;
CREATE POLICY platform_admin_bypass ON public.substitution_assignments
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));
