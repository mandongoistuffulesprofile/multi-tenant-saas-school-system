-- 0095_sync_reliability.sql — offline sync, session and export reliability.
--
-- * sync_conflicts.entity_id stores natural-key composites (event|learner|strand
--   and register|learner), not UUIDs. Text is the correct type and stops a real
--   conflict from aborting the whole push transaction.
-- * Soft deletes on the two syncable tables so a deletion can reach offline
--   devices as a tombstone.
-- * Natural-key uniqueness on assessment results and attendance marks so two
--   devices editing the same cell do not create duplicate rows.
-- * Refresh-token families and last-used tracking for a rotation grace window,
--   idle timeout and absolute session cap.
-- * Export-job lease columns so a reaper can recover jobs stranded in
--   PROCESSING by a crashed worker.

ALTER TABLE public.sync_conflicts
    ALTER COLUMN entity_id TYPE text USING entity_id::text;

ALTER TABLE public.assessment_results
    ADD COLUMN IF NOT EXISTS deleted_at timestamp with time zone;
ALTER TABLE public.attendance_marks
    ADD COLUMN IF NOT EXISTS deleted_at timestamp with time zone;
ALTER TABLE public.attendance_marks
    ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE public.attendance_marks
    ADD COLUMN IF NOT EXISTS server_ts timestamp with time zone NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_assessment_results_tenant_server_ts
    ON public.assessment_results (tenant_id, server_ts, result_id);
CREATE INDEX IF NOT EXISTS idx_attendance_marks_tenant_server_ts
    ON public.attendance_marks (tenant_id, server_ts, mark_id);

-- Unique natural keys. Existing duplicate rows (if any) are preserved; the
-- index is skipped with a notice so deployment is not blocked by old data.
DO $$
BEGIN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_assessment_results_natural
        ON public.assessment_results (
            tenant_id, event_id, learner_id,
            COALESCE(sub_strand_id, '00000000-0000-0000-0000-000000000000'::uuid)
        );
EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'uq_assessment_results_natural not created: duplicate assessment results exist';
END $$;

DO $$
BEGIN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_marks_natural
        ON public.attendance_marks (tenant_id, register_id, learner_id);
EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'uq_attendance_marks_natural not created: duplicate attendance marks exist';
END $$;

-- One active enrolment per fingerprint per tenant.
DO $$
BEGIN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_devices_tenant_fingerprint_active
        ON public.devices (tenant_id, fingerprint)
        WHERE revoked_at IS NULL;
EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'uq_devices_tenant_fingerprint_active not created: duplicate devices exist';
END $$;

ALTER TABLE public.refresh_tokens
    ADD COLUMN IF NOT EXISTS family_id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE public.refresh_tokens
    ADD COLUMN IF NOT EXISTS last_used_at timestamp with time zone NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family
    ON public.refresh_tokens (family_id);

ALTER TABLE public.exports
    ADD COLUMN IF NOT EXISTS claimed_at timestamp with time zone;
ALTER TABLE public.exports
    ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_exports_processing_claimed
    ON public.exports (claimed_at)
    WHERE status = 'PROCESSING';
