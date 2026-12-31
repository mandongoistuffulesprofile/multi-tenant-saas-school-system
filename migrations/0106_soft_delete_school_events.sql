-- Migration 0106: soft-delete for school_events
ALTER TABLE public.school_events
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_school_events_tenant_deleted
  ON public.school_events (tenant_id, deleted_at);