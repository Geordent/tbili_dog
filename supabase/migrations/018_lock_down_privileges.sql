-- ============================================================
-- Migration 018: close privilege-escalation paths
-- ============================================================
-- Findings (audit 2026-12-06):
--  1. update_business_settings() (SECURITY DEFINER, mig. 016) had no REVOKE, so
--     the public anon key could call it via /rest/v1/rpc and rewrite prices,
--     capacity, contacts and the landing announcement.
--  2. Mig. 011 granted INSERT/UPDATE on profiles and bookings to `authenticated`
--     with row-level policies but no column limits. A logged-in user could set
--     their own profiles.role = 'admin', or insert/update their own bookings
--     with status 'confirmed' and any price, bypassing the server.
--
-- The application never writes these tables from the browser: every write goes
-- through API routes / server components that use the service_role key (which
-- bypasses RLS and keeps ALL privileges). Reads (SELECT) are untouched, so the
-- dashboard and AuthProvider keep working.
--
-- Rollback: supabase/rollback/018_rollback.sql
-- Verify:   supabase/checks/018_verify.sql
-- ============================================================

-- A. Functions: server-only ------------------------------------------------
REVOKE ALL ON FUNCTION public.update_business_settings(JSONB, JSONB)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_business_settings(JSONB, JSONB)
    TO service_role;

REVOKE ALL ON FUNCTION public.expire_stale_pending_bookings()
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_stale_pending_bookings()
    TO service_role;

-- B. Tables: no direct writes from browser roles ---------------------------
REVOKE INSERT, UPDATE, DELETE ON public.profiles FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.bookings FROM anon, authenticated;

-- service_role keeps full access (explicit, idempotent).
GRANT ALL ON public.profiles TO service_role;
GRANT ALL ON public.bookings TO service_role;
