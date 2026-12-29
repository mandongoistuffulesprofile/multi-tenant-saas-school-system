ALTER TABLE public.generated_timetables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.generated_timetables FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.generated_timetables;
CREATE POLICY tenant_isolation ON public.generated_timetables
    USING (tenant_id = current_tenant_id())
    WITH CHECK (tenant_id = current_tenant_id());

DROP POLICY IF EXISTS platform_admin_bypass ON public.generated_timetables;
CREATE POLICY platform_admin_bypass ON public.generated_timetables
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'skulapp_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.generated_timetables TO skulapp_app;
    END IF;
END $$;