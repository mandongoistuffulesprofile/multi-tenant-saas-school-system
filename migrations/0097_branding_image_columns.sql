-- 0097_branding_image_columns.sql
-- School logos, stamps and signatures are stored as data URLs (up to 700 KB),
-- so the branding columns must hold text rather than a short varchar.

ALTER TABLE public.schools
    ALTER COLUMN logo_ref TYPE text,
    ALTER COLUMN stamp_ref TYPE text,
    ALTER COLUMN head_signature_ref TYPE text;
