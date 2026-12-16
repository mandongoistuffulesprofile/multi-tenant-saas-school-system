-- 0080_learner_jss_onboarding.sql
-- JSS admission fields collected on the paper admission form:
-- boarding house/dorm, medical conditions, previous school and the
-- Religious Education option (CRE / IRE / HRE).
--
-- All columns are additive and nullable so existing learners keep working.

ALTER TABLE public.learners
    ADD COLUMN IF NOT EXISTS house_dorm character varying(100),
    ADD COLUMN IF NOT EXISTS medical_conditions text,
    ADD COLUMN IF NOT EXISTS previous_school character varying(150),
    ADD COLUMN IF NOT EXISTS re_option character varying(20);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.learners'::regclass
          AND conname = 'learners_re_option_chk'
    ) THEN
        ALTER TABLE public.learners
            ADD CONSTRAINT learners_re_option_chk CHECK (
                re_option IS NULL OR re_option IN ('CRE', 'IRE', 'HRE')
            ) NOT VALID;
    END IF;
END $$;

ALTER TABLE public.learners VALIDATE CONSTRAINT learners_re_option_chk;

-- RLS is already enabled and forced on learners; no policy change needed.
