-- 0081_guardian_jss_onboarding.sql
-- Guardian details collected on the JSS admission form.
-- guardian ID (id_no_enc) and secondary phone (alt_phone) already exist on
-- guardians; this adds village, occupation and the admission consent flags.
--
-- All columns are additive and nullable/defaulted so existing guardians keep
-- working.

ALTER TABLE public.guardians
    ADD COLUMN IF NOT EXISTS village character varying(120),
    ADD COLUMN IF NOT EXISTS occupation character varying(120),
    ADD COLUMN IF NOT EXISTS consent_photo boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS consent_medical boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS consent_data boolean NOT NULL DEFAULT false;

-- RLS is already enabled and forced on guardians; no policy change needed.
