-- 0085_cross_school_rules.sql
--
-- One person, one school — unless a school admin explicitly allows shared
-- staff. One active learner record per learner across all schools.
--
-- Staff rule: tenant_memberships.cross_school_allowed is set only by the staff
-- form when a school admin ticks "Allow shared staff". The partial unique index
-- then allows at most one active staff membership per user that is not marked
-- allowed. A second school without the flag violates the index, so the rule
-- holds even when a caller skips the UI. Parents, guardians and platform
-- administrators are not staff memberships and are not covered.
--
-- Learner rule: national learner numbers (UPI / KEMIS UPI) and the identity
-- triple (first name, last name, date of birth) must not match another active
-- learner in any school. Only ACTIVE learners are indexed, so a learner who has
-- been transferred out or archived at the old school can be admitted at a new
-- one without clearing history.

ALTER TABLE public.tenant_memberships
    ADD COLUMN IF NOT EXISTS cross_school_allowed boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.tenant_memberships.cross_school_allowed IS
    'True only when a school admin explicitly allowed this staff member to also belong to another school.';

-- Keep existing shared staff working: mark every active staff membership of a
-- user who already has more than one active staff membership as explicitly
-- allowed before the unique rule is enforced.
UPDATE public.tenant_memberships tm
   SET cross_school_allowed = true,
       updated_at = now()
 WHERE tm.status = 'ACTIVE'
   AND tm.role IN ('SCHOOL_ADMIN', 'HEAD', 'DEPUTY', 'BURSAR', 'CLERK', 'TEACHER', 'ADMIN')
   AND EXISTS (
       SELECT 1
         FROM public.tenant_memberships o
        WHERE o.user_id = tm.user_id
          AND o.membership_id <> tm.membership_id
          AND o.status = 'ACTIVE'
          AND o.role IN ('SCHOOL_ADMIN', 'HEAD', 'DEPUTY', 'BURSAR', 'CLERK', 'TEACHER', 'ADMIN')
   );

CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_memberships_single_school_staff
    ON public.tenant_memberships (user_id)
    WHERE status = 'ACTIVE'
      AND role IN ('SCHOOL_ADMIN', 'HEAD', 'DEPUTY', 'BURSAR', 'CLERK', 'TEACHER', 'ADMIN')
      AND cross_school_allowed = false;

-- Cross-school learner identity checks. These indexes are global on purpose,
-- so they apply across all tenants even though tenant RLS hides other schools.
CREATE UNIQUE INDEX IF NOT EXISTS uq_learners_active_upi_across_schools
    ON public.learners (upper(btrim(upi_nemis_number)))
    WHERE status = 'ACTIVE'
      AND upi_nemis_number IS NOT NULL
      AND btrim(upi_nemis_number) <> '';

CREATE UNIQUE INDEX IF NOT EXISTS uq_learners_active_kemis_upi_across_schools
    ON public.learners (upper(btrim(kemis_upi)))
    WHERE status = 'ACTIVE'
      AND kemis_upi IS NOT NULL
      AND btrim(kemis_upi) <> '';

CREATE UNIQUE INDEX IF NOT EXISTS uq_learners_active_identity_across_schools
    ON public.learners (lower(btrim(first_name)), lower(btrim(last_name)), date_of_birth)
    WHERE status = 'ACTIVE'
      AND date_of_birth IS NOT NULL;
