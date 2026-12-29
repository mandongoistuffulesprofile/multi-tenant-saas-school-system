-- 0104_school_events.sql
-- Stores school events posted by admins for a tenant.

CREATE TABLE IF NOT EXISTS public.school_events (
    event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id character varying(50) NOT NULL REFERENCES public.schools (tenant_id) ON DELETE CASCADE,
    title text NOT NULL,
    description text,
    event_date timestamp with time zone NOT NULL,
    image_url text,
    created_by uuid REFERENCES public.tenant_memberships (membership_id) ON DELETE SET NULL,
    created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_school_events_tenant_date
    ON public.school_events (tenant_id, event_date);