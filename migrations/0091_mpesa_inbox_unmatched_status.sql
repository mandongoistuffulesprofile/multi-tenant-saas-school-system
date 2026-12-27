-- 0091_mpesa_inbox_unmatched_status.sql — allow the manual-review statuses used
-- by the M-Pesa inbox resolver. The original CHECK only allowed PENDING,
-- PROCESSED, FAILED and IGNORED, so MarkMpesaInboxUnmatched and any
-- MANUAL_REVIEW hand-off failed on a migrated database.

ALTER TABLE public.mpesa_inbox
    DROP CONSTRAINT IF EXISTS mpesa_inbox_status_check;

ALTER TABLE public.mpesa_inbox
    ADD CONSTRAINT mpesa_inbox_status_check
    CHECK (status IN ('PENDING', 'PROCESSED', 'FAILED', 'IGNORED', 'UNMATCHED', 'MANUAL_REVIEW'));
