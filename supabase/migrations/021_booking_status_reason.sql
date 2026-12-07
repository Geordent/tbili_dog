-- ============================================================
-- Migration 021: reason shown to the client when a booking is rejected or
-- cancelled by the business. Optional; NULL = no reason given.
-- Set by the admin API / bot together with the status, cleared on confirm.
-- Clients already read their own bookings (RLS), so the dashboard sees it.
-- ============================================================
ALTER TABLE public.bookings
    ADD COLUMN IF NOT EXISTS status_reason TEXT
    CHECK (status_reason IS NULL OR char_length(status_reason) <= 300);
