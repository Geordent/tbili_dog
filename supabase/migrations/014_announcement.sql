-- ============================================================
-- Migration 014: Landing announcement
--   Admin-editable announcement shown in the hero badge on the
--   landing page (replaces the previously hardcoded seasonal text).
--   Empty string = no announcement (the badge is hidden).
-- ============================================================

ALTER TABLE public.app_settings
    ADD COLUMN IF NOT EXISTS announcement TEXT NOT NULL DEFAULT '';
