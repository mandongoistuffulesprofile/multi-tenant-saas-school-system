-- Migration 0107: favicon for school branding
ALTER TABLE public.schools
  ADD COLUMN IF NOT EXISTS favicon_ref text;