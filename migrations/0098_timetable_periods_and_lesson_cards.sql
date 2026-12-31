-- 0098_timetable_periods_and_lesson_cards.sql
-- Period definitions and lesson cards for the timetable module.
-- tenant_id is VARCHAR(50) to match schools(tenant_id).

CREATE TABLE IF NOT EXISTS public.periods (
    period_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id character varying(50) NOT NULL REFERENCES public.schools (tenant_id) ON DELETE CASCADE,
    period_num smallint NOT NULL CHECK (period_num BETWEEN 1 AND 8),
    start_time time NOT NULL,
    end_time time NOT NULL,
    is_break boolean NOT NULL DEFAULT FALSE,
    created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_periods_tenant
    ON public.periods (tenant_id, period_num);

CREATE TABLE IF NOT EXISTS public.lesson_cards (
    lesson_card_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id character varying(50) NOT NULL REFERENCES public.schools (tenant_id) ON DELETE CASCADE,
    subject_name text NOT NULL,
    staff_membership_id uuid REFERENCES public.tenant_memberships (membership_id) ON DELETE SET NULL,
    class_group_id uuid REFERENCES public.class_groups (class_group_id) ON DELETE CASCADE,
    weekly_freq smallint NOT NULL DEFAULT 1 CHECK (weekly_freq BETWEEN 1 AND 10),
    double_period boolean NOT NULL DEFAULT FALSE,
    preferred_room character varying(50) NOT NULL DEFAULT '',
    constraints jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_lesson_cards_tenant
    ON public.lesson_cards (tenant_id);