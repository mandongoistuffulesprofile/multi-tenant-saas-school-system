-- 0099_rls_and_grants_for_periods_and_lesson_cards.sql
-- Row-level security and grants for the timetable module tables.

ALTER TABLE public.periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.periods FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.periods;
CREATE POLICY tenant_isolation ON public.periods
    USING (tenant_id = current_tenant_id())
    WITH CHECK (tenant_id = current_tenant_id());

DROP POLICY IF EXISTS platform_admin_bypass ON public.periods;
CREATE POLICY platform_admin_bypass ON public.periods
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

ALTER TABLE public.lesson_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lesson_cards FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.lesson_cards;
CREATE POLICY tenant_isolation ON public.lesson_cards
    USING (tenant_id = current_tenant_id())
    WITH CHECK (tenant_id = current_tenant_id());

DROP POLICY IF EXISTS platform_admin_bypass ON public.lesson_cards;
CREATE POLICY platform_admin_bypass ON public.lesson_cards
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'skulapp_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.periods TO skulapp_app;
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.lesson_cards TO skulapp_app;
    END IF;
END $$;