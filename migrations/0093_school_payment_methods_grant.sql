-- 0093_school_payment_methods_grant.sql — let the application role use the
-- payment-methods table created in 0089. Deployments that run migrations as a
-- separate owner/migrator role need this explicit grant; databases whose app
-- role is also the owner keep working unchanged.

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'skulapp_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.school_payment_methods TO skulapp_app;
    END IF;
END $$;
