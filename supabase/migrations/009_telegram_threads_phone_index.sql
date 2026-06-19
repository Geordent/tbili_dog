-- ============================================
-- Migration: Index telegram_threads.phone for matching
-- ============================================
-- The profile-sync and booking paths used to fetch ALL telegram_threads rows
-- and match phones in JS (O(n) full scan). They now push a suffix match to the
-- database via LIKE '%<last9digits>'. This index supports text_pattern_ops so
-- the planner can use it for the anchored portion; for the small expected row
-- count it primarily avoids loading the whole table into the app.
-- ============================================

CREATE INDEX IF NOT EXISTS idx_telegram_threads_phone
    ON public.telegram_threads (phone)
    WHERE phone IS NOT NULL;
