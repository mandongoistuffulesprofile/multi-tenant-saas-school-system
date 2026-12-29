-- 0100_generated_timetables.sql
-- Stores generated timetables per tenant.

CREATE TABLE IF NOT EXISTS public.generated_timetables (
    timetable_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id character varying(50) NOT NULL REFERENCES public.schools (tenant_id) ON DELETE CASCADE,
    name text NOT NULL DEFAULT '',
    schedule jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_generated_timetables_tenant
    ON public.generated_timetables (tenant_id, created_at DESC);
