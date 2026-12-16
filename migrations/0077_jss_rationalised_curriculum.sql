-- 0077_jss_rationalised_curriculum.sql
--
-- Align the seeded Junior School curriculum with the rationalised KICD design:
-- nine compulsory learning areas, with no optional or extra area.
--
-- 0047 shipped ten JSS areas, including Business Studies (BST_JSS), and used
-- the pre-rationalisation name "Agriculture" for AGR_JSS. The rationalised
-- list is English, Kiswahili, Mathematics, Integrated Science, Social Studies,
-- Religious Education, Pre-Technical Studies, Agriculture and Nutrition, and
-- Creative Arts and Sports.
--
-- Business Studies is removed only when no school data points at it, so a
-- database that already recorded work under it keeps those rows intact.
--
-- Each statement changes only rows that still differ, so the migration is
-- safe to re-run and leaves a school's own edits alone.
--
-- The JSS weekly lesson total is also corrected: 40 lessons plus one Pastoral
-- Programme lesson is 41, not 45. Fresh databases get the same value from
-- seed/0001_demo.sql.

UPDATE public.learning_areas
   SET name = 'Agriculture and Nutrition',
       updated_at = now()
 WHERE code = 'AGR_JSS'
   AND grade_band = 'JSS'
   AND name <> 'Agriculture and Nutrition';

UPDATE public.learning_areas la
   SET sort_order = v.ord,
       updated_at = now()
  FROM (VALUES
      ('ENG_JSS', 1),
      ('KIS_JSS', 2),
      ('MAT_JSS', 3),
      ('ISC_JSS', 4),
      ('SST_JSS', 5),
      ('RE_JSS', 6),
      ('PTS_JSS', 7),
      ('AGR_JSS', 8),
      ('CAS_JSS', 9)
  ) AS v(code, ord)
 WHERE la.code = v.code
   AND la.grade_band = 'JSS'
   AND la.sort_order <> v.ord;

DELETE FROM public.learning_areas la
 WHERE la.code = 'BST_JSS'
   AND la.grade_band = 'JSS'
   AND NOT EXISTS (
       SELECT 1 FROM public.assessment_events ae
        WHERE ae.learning_area_id = la.area_id
   )
   AND NOT EXISTS (
       SELECT 1
         FROM public.assessment_results ar
         JOIN public.sub_strands ss ON ss.sub_strand_id = ar.sub_strand_id
         JOIN public.strands st ON st.strand_id = ss.strand_id
        WHERE st.area_id = la.area_id
   )
   AND NOT EXISTS (
       SELECT 1 FROM public.national_assessment_results n
        WHERE n.learning_area_id = la.area_id
   )
   AND NOT EXISTS (
       SELECT 1 FROM public.report_card_comments rc
        WHERE rc.learning_area_id = la.area_id
   );

UPDATE public.grades
   SET lessons_per_week = 41
 WHERE grade_id IN ('G7', 'G8', 'G9')
   AND level_band = 'JSS'
   AND lessons_per_week <> 41;
