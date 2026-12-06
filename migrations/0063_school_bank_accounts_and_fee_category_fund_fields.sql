-- 0063_school_bank_accounts_and_fee_category_fund_fields.sql
-- Vote-head + single-Paybill cashbook slice (scope from doc section 8).
-- Adds tenant-scoped bank accounts and extends fee_categories with the
-- fund-account / priority / tax_mode fields that drive allocation ordering
-- and the optional future eTIMS hook (tax_mode only; no eTIMS API shipped).

ALTER TABLE public.fee_categories
    ADD COLUMN IF NOT EXISTS fund_account_id uuid,
    ADD COLUMN IF NOT EXISTS priority int NOT NULL DEFAULT 999,
    ADD COLUMN IF NOT EXISTS tax_mode varchar(20) NOT NULL DEFAULT 'EXEMPT'
        CHECK (tax_mode IN ('EXEMPT', 'VATABLE'));

CREATE TABLE IF NOT EXISTS public.school_bank_accounts (
    account_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id character varying(50) NOT NULL,
    label character varying(120) NOT NULL,
    bank_name character varying(120) NOT NULL DEFAULT '',
    account_number character varying(64) NOT NULL DEFAULT '',
    account_prefix character varying(12) NOT NULL DEFAULT '',
    is_primary_collection boolean NOT NULL DEFAULT false,
    created_by uuid,
    created_at timestamptz NOT NULL DEFAULT NOW(),
    updated_at timestamptz NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_school_bank_accounts_tenant_not_null CHECK (tenant_id IS NOT NULL) NOT VALID
);
ALTER TABLE public.school_bank_accounts VALIDATE CONSTRAINT chk_school_bank_accounts_tenant_not_null;

ALTER TABLE public.school_bank_accounts
    ADD CONSTRAINT uq_school_bank_accounts_tenant_label
        UNIQUE (tenant_id, label);

-- RLS: every tenant table already has ENABLE + FORCE from earlier migrations;
-- add the isolation policy if it is missing (idempotent).
DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policy p
        JOIN pg_class c ON c.oid = p.polrelid
        WHERE c.relname = 'school_bank_accounts'
          AND p.polname = 'tenant_isolation_school_bank_accounts'
    ) THEN
        ALTER TABLE public.school_bank_accounts ENABLE ROW LEVEL SECURITY;
        ALTER TABLE public.school_bank_accounts FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation_school_bank_accounts ON public.school_bank_accounts
            FOR ALL
            USING (tenant_id = current_setting('app.current_tenant_id', true))
            WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true));
    END IF;
END $$;

COMMENT ON COLUMN public.fee_categories.fund_account_id IS
    'optional link to school_bank_accounts.account_id; empty until a school maps a vote-head to a collection account';
COMMENT ON COLUMN public.fee_categories.priority IS
    'allocation order within a payment (lower = earlier); 999 = no explicit ordering';
COMMENT ON COLUMN public.fee_categories.tax_mode IS
    'EXEMPT (default for the Kenyan target market) or VATABLE (future eTIMS in-road only; no invoicing API in this turn)';
