-- ============================================
-- Migration: Expire stale pending bookings
-- ============================================
-- Pending bookings occupy capacity in check_booking_availability /
-- get_unavailable_dates but are never released if the client abandons the flow.
-- Over time this leaks capacity (days appear full though nobody confirmed).
--
-- This function cancels pending bookings older than 48h. Call it opportunistically
-- from the API (availability checks and booking creation) so capacity self-heals
-- without requiring external cron infrastructure.
-- ============================================

CREATE OR REPLACE FUNCTION expire_stale_pending_bookings()
RETURNS INTEGER AS $$
DECLARE
    v_count INTEGER;
BEGIN
    UPDATE bookings
    SET status = 'cancelled'
    WHERE status = 'pending'
      AND created_at < NOW() - INTERVAL '48 hours';

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
