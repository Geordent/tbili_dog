-- ============================================================
-- Migration 028: statistics of requests refused by the site
-- ============================================================
-- Owner's request (2026-12-10): how many requests did the site refuse because
-- there was no place (boarding full), the sitter was already taken (one
-- confirmed home visit per day, 027) or the day was closed by an admin.
--
-- booking_refusals keeps one row per refused submission, written by the app
-- server at the moment of the refusal (/api/bookings, /api/leads). No personal
-- data: the requested days, the service, the reason, where it came from and
-- a salted hash of the phone (to count distinct people, the raw phone is
-- never stored).
-- Server-only: RLS forced, no browser grants.
--
-- Rollback: supabase/rollback/028_rollback.sql
-- Verify:   supabase/checks/028_verify.sql
-- ============================================================

CREATE TABLE IF NOT EXISTS public.booking_refusals (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reason     TEXT NOT NULL CHECK (reason IN ('no_spots', 'visit_taken', 'closed')),
    service    TEXT NOT NULL CHECK (service IN ('hotel', 'daycare', 'grooming')),
    start_date DATE NOT NULL,
    end_date   DATE NOT NULL,
    source     TEXT NOT NULL CHECK (source IN ('site', 'lead')),
    client_key TEXT NULL CHECK (client_key IS NULL OR char_length(client_key) <= 64),
    CONSTRAINT booking_refusals_range_ok CHECK (end_date >= start_date AND end_date - start_date <= 366)
);

CREATE INDEX IF NOT EXISTS idx_booking_refusals_time ON public.booking_refusals (created_at);

ALTER TABLE public.booking_refusals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_refusals FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Service role all booking refusals" ON public.booking_refusals;
CREATE POLICY "Service role all booking refusals" ON public.booking_refusals FOR ALL
    USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');
REVOKE ALL ON public.booking_refusals FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.booking_refusals TO service_role;
