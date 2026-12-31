ALTER TABLE public.school_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_events FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.school_events;
CREATE POLICY tenant_isolation ON public.school_events
    USING (tenant_id = current_tenant_id())
    WITH CHECK (tenant_id = current_tenant_id());

DROP POLICY IF EXISTS platform_admin_bypass ON public.school_events;
CREATE POLICY platform_admin_bypass ON public.school_events
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'skulapp_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.school_events TO skulapp_app;
    END IF;
END $$;