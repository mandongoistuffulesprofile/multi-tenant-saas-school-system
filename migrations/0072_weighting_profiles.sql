-- 0072_weighting_profiles.sql — global KPSEA weighting profiles.
--
-- A weighting profile says how a composite score is built from earlier term
-- results and the final exam, for example G4 0.20 + G5 0.20 + G6 0.20 + Exam
-- 0.40 for KPSEA. The Ministry sets the weights once, so a profile belongs to
-- the curriculum and not to one school: every school reads the same row. The
-- table is global like grades and learning_areas, so it carries no tenant_id and
-- no RLS policy.
--
-- The shape was first written in migrations/archive/slice3/022_create_evidence_
-- competency_remarks_sync.sql, which is audit history and is never applied to a
-- fresh database. This file makes it canonical: internal/platform writes
-- profiles from the platform console, internal/assessment lists them and checks
-- assessment_events.weighting_profile_id against them.

CREATE TABLE IF NOT EXISTS public.weighting_profiles (
    profile_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name character varying(100) NOT NULL,
    description text,
    grade_id character varying(20) NOT NULL
        REFERENCES public.grades (grade_id) ON DELETE CASCADE,
    -- Keys are result buckets ("G4", "G5", "G6", "EXAM"); values are fractions
    -- that the report engine normalises to 1.
    weights jsonb NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(weights) = 'object'),
    is_default boolean NOT NULL DEFAULT false,
    created_by uuid REFERENCES public.users (user_id) ON DELETE SET NULL,
    created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_weighting_profiles_grade
    ON public.weighting_profiles (grade_id);
CREATE INDEX IF NOT EXISTS idx_weighting_profiles_default
    ON public.weighting_profiles (is_default) WHERE is_default;

COMMENT ON TABLE public.weighting_profiles IS
'Global composite-score weights per grade (for example KPSEA); shared by every school.';
COMMENT ON COLUMN public.weighting_profiles.weights IS
'Result bucket to fraction, for example {"G4":0.20,"G5":0.20,"G6":0.20,"EXAM":0.40}.';

-- The national KPSEA composite, seeded once when the grade exists. The NOT
-- EXISTS guard keeps this safe on a database that already has the profile.
INSERT INTO public.weighting_profiles (name, description, grade_id, weights, is_default)
SELECT 'KPSEA Composite',
       'KPSEA composite: G4 0.20 + G5 0.20 + G6 0.20 + Exam 0.40',
       g.grade_id,
       '{"G4": 0.20, "G5": 0.20, "G6": 0.20, "EXAM": 0.40}'::jsonb,
       true
FROM public.grades g
WHERE g.grade_id = 'G6'
  AND NOT EXISTS (
      SELECT 1
      FROM public.weighting_profiles wp
      WHERE wp.grade_id = 'G6' AND wp.name = 'KPSEA Composite'
  );
