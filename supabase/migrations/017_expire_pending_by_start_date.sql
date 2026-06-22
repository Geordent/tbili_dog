-- ============================================================
-- Migration 017: expire pending bookings whose start date has passed
-- ============================================================
-- expire_stale_pending_bookings() previously only cancelled pending bookings
-- older than 48h (by created_at). A booking created shortly before its start
-- date could therefore stay 'pending' past check-in and keep holding capacity
-- even though it was never confirmed.
--
-- Now we also release a pending hold once its start day is fully in the past
-- (start_date < CURRENT_DATE) — a booking for *today* still survives the day so
-- the admin can confirm it day-of, but an unconfirmed booking for a day that
-- has already passed frees its slot.
-- ============================================================

CREATE OR REPLACE FUNCTION expire_stale_pending_bookings()
RETURNS INTEGER AS $$
DECLARE
    v_count INTEGER;
BEGIN
    UPDATE bookings
    SET status = 'cancelled'
    WHERE status = 'pending'
      AND (
        created_at < NOW() - INTERVAL '48 hours'
        OR start_date < CURRENT_DATE
      );

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
