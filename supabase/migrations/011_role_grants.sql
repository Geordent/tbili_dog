-- ============================================================
-- Migration 011: explicit table privileges for the authenticated role
-- ============================================================
-- Supabase Cloud grants these implicitly via ALTER DEFAULT PRIVILEGES, so it
-- "just worked" there. A fresh self-hosted / local Postgres does NOT, so a
-- logged-in user's own reads/writes hit "permission denied for table ..."
-- BEFORE RLS is even evaluated. Grant explicitly — RLS still restricts which
-- rows each user can see/modify.
--
-- (services / app_settings were granted in 010; telegram_threads in 003.)
-- ============================================================

GRANT SELECT, INSERT, UPDATE          ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE  ON public.pets     TO authenticated;
GRANT SELECT, INSERT, UPDATE          ON public.bookings TO authenticated;
