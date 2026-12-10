-- 0071_precompute_summary_tables.sql — precomputed read models for heavy workloads.
--
-- learner_fee_balance_summary keeps one row per learner with the totals that
-- finance dashboards and statements otherwise recompute from invoices on every
-- request. class_ranking_summary keeps one row per published report card with
-- its class position and aggregate score. Both are refreshed by the application
-- on payment and grade-publish events (see internal/summary).

CREATE TABLE IF NOT EXISTS public.learner_fee_balance_summary (
    tenant_id character varying(50) NOT NULL,
    learner_id uuid NOT NULL,
    total_invoiced numeric(12,2) NOT NULL DEFAULT 0,
    total_paid numeric(12,2) NOT NULL DEFAULT 0,
    outstanding numeric(12,2) NOT NULL DEFAULT 0,
    invoice_count integer NOT NULL DEFAULT 0,
    updated_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT pk_learner_fee_balance_summary PRIMARY KEY (tenant_id, learner_id)
);

CREATE TABLE IF NOT EXISTS public.class_ranking_summary (
    tenant_id character varying(50) NOT NULL,
    run_id uuid NOT NULL,
    card_id uuid NOT NULL,
    learner_id uuid NOT NULL,
    grade_id character varying(20) NOT NULL,
    position integer NOT NULL DEFAULT 0,
    total_score numeric(12,2) NOT NULL DEFAULT 0,
    max_score numeric(12,2) NOT NULL DEFAULT 0,
    percentage numeric(6,2) NOT NULL DEFAULT 0,
    published_at timestamp with time zone,
    updated_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT pk_class_ranking_summary PRIMARY KEY (tenant_id, card_id)
);

CREATE INDEX IF NOT EXISTS idx_class_ranking_summary_run
    ON public.class_ranking_summary (tenant_id, run_id);

ALTER TABLE public.learner_fee_balance_summary ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learner_fee_balance_summary FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.learner_fee_balance_summary;
CREATE POLICY tenant_isolation ON public.learner_fee_balance_summary
    USING (tenant_id = public.current_tenant_id())
    WITH CHECK (tenant_id = public.current_tenant_id());
DROP POLICY IF EXISTS platform_admin_bypass ON public.learner_fee_balance_summary;
CREATE POLICY platform_admin_bypass ON public.learner_fee_balance_summary
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

ALTER TABLE public.class_ranking_summary ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_ranking_summary FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.class_ranking_summary;
CREATE POLICY tenant_isolation ON public.class_ranking_summary
    USING (tenant_id = public.current_tenant_id())
    WITH CHECK (tenant_id = public.current_tenant_id());
DROP POLICY IF EXISTS platform_admin_bypass ON public.class_ranking_summary;
CREATE POLICY platform_admin_bypass ON public.class_ranking_summary
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

COMMENT ON TABLE public.learner_fee_balance_summary IS
'Precomputed per-learner fee totals; refreshed on invoice and payment events.';
COMMENT ON TABLE public.class_ranking_summary IS
'Precomputed published report-card positions; refreshed on grade publish.';