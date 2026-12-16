-- 0082_grade_lesson_defaults.sql
-- Per-grade weekly lesson defaults for the rationalised JSS curriculum.
--
-- The timetable builder needs to know how many lessons each learning area
-- requires each week for a grade. These are global reference data like grades
-- and learning_areas (no tenant_id, no RLS): every school follows the same
-- KICD lesson allocation.
--
-- subject_code matches the codes in learning_areas (for example ENG_JSS) and
-- the subject_id values used by timetable_slots and teaching_assignments.
-- Pastoral Programme is not a learning area, so it uses its own code.
--
-- The JSS totals add up to 41: nine learning areas (40 lessons) plus one
-- Pastoral Programme lesson, matching grades.lessons_per_week for G7-G9.

CREATE TABLE IF NOT EXISTS public.grade_lesson_defaults (
    grade_id character varying(20) NOT NULL
        REFERENCES public.grades (grade_id) ON DELETE CASCADE,
    subject_code character varying(50) NOT NULL,
    subject_name character varying(150) NOT NULL,
    lessons_per_week integer NOT NULL CHECK (lessons_per_week > 0),
    sort_order integer NOT NULL DEFAULT 0,
    created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT grade_lesson_defaults_pkey PRIMARY KEY (grade_id, subject_code)
);

CREATE INDEX IF NOT EXISTS idx_grade_lesson_defaults_grade
    ON public.grade_lesson_defaults (grade_id, sort_order);

COMMENT ON TABLE public.grade_lesson_defaults IS
'Global weekly lesson allocation per grade and subject; shared by every school.';
COMMENT ON COLUMN public.grade_lesson_defaults.subject_code IS
'learning_areas.code, or PASTORAL for the Pastoral Programme.';

-- Make sure the Grade 7-9 reference rows exist before pointing defaults at
-- them. Fresh databases only get grades from the demo seed, and migrations
-- run before seeds, so a production database could otherwise have no JSS rows.
INSERT INTO public.grades (grade_id, grade_label, level_band, lessons_per_week)
VALUES
    ('G7', 'Grade 7', 'JSS', 41),
    ('G8', 'Grade 8', 'JSS', 41),
    ('G9', 'Grade 9', 'JSS', 41)
ON CONFLICT (grade_id) DO NOTHING;

-- Seed the rationalised JSS allocation for Grade 7, 8 and 9.
INSERT INTO public.grade_lesson_defaults
    (grade_id, subject_code, subject_name, lessons_per_week, sort_order)
SELECT g.grade_id, d.subject_code, d.subject_name, d.lessons_per_week, d.sort_order
FROM public.grades g
CROSS JOIN (VALUES
    ('ENG_JSS', 'English', 5, 1),
    ('KIS_JSS', 'Kiswahili', 4, 2),
    ('MAT_JSS', 'Mathematics', 5, 3),
    ('RE_JSS',  'Religious Education', 4, 4),
    ('SST_JSS', 'Social Studies', 4, 5),
    ('ISC_JSS', 'Integrated Science', 5, 6),
    ('PTS_JSS', 'Pre-Technical Studies', 4, 7),
    ('AGR_JSS', 'Agriculture and Nutrition', 4, 8),
    ('CAS_JSS', 'Creative Arts and Sports', 5, 9),
    ('PASTORAL', 'Pastoral Programme', 1, 10)
) AS d(subject_code, subject_name, lessons_per_week, sort_order)
WHERE g.grade_id IN ('G7', 'G8', 'G9')
ON CONFLICT (grade_id, subject_code) DO NOTHING;

-- Global reference data is read-only for the application roles.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'skulapp_app') THEN
        GRANT SELECT ON public.grade_lesson_defaults TO skulapp_app;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'skulapp_writer') THEN
        GRANT SELECT ON public.grade_lesson_defaults TO skulapp_writer;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'skulapp_reader') THEN
        GRANT SELECT ON public.grade_lesson_defaults TO skulapp_reader;
    END IF;
END $$;
