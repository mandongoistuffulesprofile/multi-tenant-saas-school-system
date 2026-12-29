-- 0102_teacher_availability.sql
-- Marks when a teacher is available for a period on a given day.

CREATE TABLE IF NOT EXISTS public.teacher_availability (
    tenant_id character varying(50) NOT NULL REFERENCES public.schools (tenant_id) ON DELETE CASCADE,
    staff_membership_id uuid NOT NULL REFERENCES public.tenant_memberships (membership_id) ON DELETE CASCADE,
    day_of_week smallint NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
    period_id uuid NOT NULL REFERENCES public.periods (period_id) ON DELETE CASCADE,
    available boolean NOT NULL DEFAULT TRUE,
    created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (tenant_id, staff_membership_id, day_of_week, period_id)
);

CREATE INDEX IF NOT EXISTS idx_teacher_availability_staff
    ON public.teacher_availability (tenant_id, staff_membership_id);