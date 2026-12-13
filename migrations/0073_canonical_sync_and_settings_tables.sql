-- 0073_canonical_sync_and_settings_tables.sql — three tables that only existed
-- in migrations/archive.
--
-- sync_log, tenant_curriculum_pins and admin_in_kind_settings were written in
-- migrations/archive/slice3, which is audit history and is never applied to a
-- fresh database. The endpoints that read them therefore failed with
-- "relation does not exist" on every database built from the canonical
-- migrations:
--
--   * POST /api/v1/sync/push          inserts and updates sync_log
--   * GET  /api/v1/sync/log           reads sync_log
--   * GET/POST /api/v1/curriculum/pin reads and upserts tenant_curriculum_pins
--   * GET/PUT /api/v1/admin/settings  reads and upserts admin_in_kind_settings
--
-- This file makes all three canonical. The shape follows the archive and the
-- queries in internal/sync, internal/curriculum and internal/admin. The two
-- tenant-scoped tables get the same RLS pair as every other tenant table:
-- tenant_isolation plus platform_admin_bypass (0028, 0060, 0066).

CREATE TABLE IF NOT EXISTS public.sync_log (
    sync_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id character varying(50) NOT NULL
        REFERENCES public.schools (tenant_id) ON DELETE CASCADE,
    -- A device can be removed while its sync history stays useful, so the
    -- device reference clears instead of deleting the log.
    device_id uuid REFERENCES public.devices (device_id) ON DELETE SET NULL,
    sync_type character varying(20) NOT NULL DEFAULT 'PUSH',
    items_sent integer NOT NULL DEFAULT 0,
    items_received integer NOT NULL DEFAULT 0,
    conflicts integer NOT NULL DEFAULT 0,
    started_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at timestamp with time zone,
    -- statusFor() in internal/sync returns COMPLETED or PARTIAL; the archive
    -- default was IN_PROGRESS and FAILED was planned.
    status character varying(20) NOT NULL DEFAULT 'IN_PROGRESS'
        CHECK (status IN ('IN_PROGRESS', 'COMPLETED', 'PARTIAL', 'FAILED')),
    error_message text
);

CREATE INDEX IF NOT EXISTS idx_sync_log_tenant
    ON public.sync_log (tenant_id);
CREATE INDEX IF NOT EXISTS idx_sync_log_device
    ON public.sync_log (device_id);
CREATE INDEX IF NOT EXISTS idx_sync_log_status
    ON public.sync_log (status);

ALTER TABLE public.sync_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sync_log FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.sync_log;
CREATE POLICY tenant_isolation ON public.sync_log
    USING (tenant_id = public.current_tenant_id())
    WITH CHECK (tenant_id = public.current_tenant_id());

DROP POLICY IF EXISTS platform_admin_bypass ON public.sync_log;
CREATE POLICY platform_admin_bypass ON public.sync_log
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

COMMENT ON TABLE public.sync_log IS
'One row per offline sync session; written by POST /sync/push, read by GET /sync/log.';

-- Which curriculum version a school has pinned. One row per school, so the
-- upsert in internal/curriculum can use ON CONFLICT (tenant_id).
CREATE TABLE IF NOT EXISTS public.tenant_curriculum_pins (
    pin_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id character varying(50) NOT NULL
        REFERENCES public.schools (tenant_id) ON DELETE CASCADE,
    version_id uuid NOT NULL
        REFERENCES public.curriculum_versions (version_id) ON DELETE CASCADE,
    pinned_by uuid REFERENCES public.users (user_id) ON DELETE SET NULL,
    pinned_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id)
);

CREATE INDEX IF NOT EXISTS idx_tenant_curriculum_pins_tenant
    ON public.tenant_curriculum_pins (tenant_id);

ALTER TABLE public.tenant_curriculum_pins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_curriculum_pins FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.tenant_curriculum_pins;
CREATE POLICY tenant_isolation ON public.tenant_curriculum_pins
    USING (tenant_id = public.current_tenant_id())
    WITH CHECK (tenant_id = public.current_tenant_id());

DROP POLICY IF EXISTS platform_admin_bypass ON public.tenant_curriculum_pins;
CREATE POLICY platform_admin_bypass ON public.tenant_curriculum_pins
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

COMMENT ON TABLE public.tenant_curriculum_pins IS
'Curriculum version pinned by each school; one row per tenant.';

-- In-kind settings edited in the admin console (for example the default
-- valuation method). One row per tenant and setting key, so the upsert in
-- internal/admin can use ON CONFLICT (tenant_id, setting_key).
CREATE TABLE IF NOT EXISTS public.admin_in_kind_settings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id character varying(50) NOT NULL
        REFERENCES public.schools (tenant_id) ON DELETE CASCADE,
    setting_key character varying(100) NOT NULL,
    setting_value jsonb NOT NULL DEFAULT '{}'::jsonb,
    description text,
    updated_by uuid REFERENCES public.users (user_id) ON DELETE SET NULL,
    created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, setting_key)
);

CREATE INDEX IF NOT EXISTS idx_admin_in_kind_settings_tenant
    ON public.admin_in_kind_settings (tenant_id);

ALTER TABLE public.admin_in_kind_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_in_kind_settings FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.admin_in_kind_settings;
CREATE POLICY tenant_isolation ON public.admin_in_kind_settings
    USING (tenant_id = public.current_tenant_id())
    WITH CHECK (tenant_id = public.current_tenant_id());

DROP POLICY IF EXISTS platform_admin_bypass ON public.admin_in_kind_settings;
CREATE POLICY platform_admin_bypass ON public.admin_in_kind_settings
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

COMMENT ON TABLE public.admin_in_kind_settings IS
'Per-school in-kind settings edited in the admin console.';
