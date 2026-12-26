-- 0089_school_payment_methods.sql — school-level active payment methods.
--
-- A bursar records money through CASH, BANK, CHEQUE, MPESA or CREDIT. Each
-- school must decide which of those methods its desk accepts, what label the
-- receipt prints, and whether a reference (slip, cheque number, M-Pesa code)
-- is required. The table is keyed by the built-in method code so existing
-- payments.source values stay valid.

CREATE TABLE IF NOT EXISTS public.school_payment_methods (
    tenant_id character varying(50) NOT NULL,
    code character varying(20) NOT NULL,
    label character varying(80) NOT NULL,
    is_active boolean NOT NULL DEFAULT true,
    requires_reference boolean NOT NULL DEFAULT false,
    instructions text NOT NULL DEFAULT '',
    sort_order integer NOT NULL DEFAULT 0,
    updated_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT pk_school_payment_methods PRIMARY KEY (tenant_id, code),
    CONSTRAINT chk_school_payment_methods_code
        CHECK (code IN ('CASH', 'BANK', 'CHEQUE', 'MPESA', 'CREDIT'))
);

ALTER TABLE public.school_payment_methods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_payment_methods FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.school_payment_methods;
CREATE POLICY tenant_isolation ON public.school_payment_methods
    USING (tenant_id = public.current_tenant_id())
    WITH CHECK (tenant_id = public.current_tenant_id());

DROP POLICY IF EXISTS platform_admin_bypass ON public.school_payment_methods;
CREATE POLICY platform_admin_bypass ON public.school_payment_methods
    USING (current_setting('app.current_user_role', true) IN ('SAAS_ADMIN', 'SUPER_ADMIN'));

COMMENT ON TABLE public.school_payment_methods IS
'School-scoped set of accepted payment methods; rows are seeded lazily on first read.';
