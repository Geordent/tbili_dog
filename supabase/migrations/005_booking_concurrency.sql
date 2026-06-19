-- ============================================
-- Migration: Serialize booking validation (fix overbooking race)
-- ============================================
-- Problem: under READ COMMITTED, two concurrent transactions booking the last
-- free slot both pass the availability check inside validate_booking() because
-- neither sees the other's uncommitted row. Result: capacity (3) is exceeded.
--
-- Fix: take a transaction-level advisory lock at the start of validation so
-- booking inserts/updates are serialized. The lock is released automatically on
-- COMMIT/ROLLBACK, after which the next transaction sees the committed rows.
-- Capacity is small and global, so a single lock key is sufficient and the
-- throughput cost is negligible.
-- ============================================

CREATE OR REPLACE FUNCTION validate_booking()
RETURNS TRIGGER AS $$
DECLARE
    v_result RECORD;
BEGIN
    -- Serialize all booking validations to prevent the TOCTOU overbooking race.
    PERFORM pg_advisory_xact_lock(hashtext('tbilidog_booking_validation'));

    -- Check availability (now race-free: concurrent inserts wait on the lock)
    SELECT * INTO v_result
    FROM check_booking_availability(
        NEW.start_date,
        NEW.end_date,
        NEW.user_id,
        CASE WHEN TG_OP = 'UPDATE' THEN OLD.id ELSE NULL END
    );

    IF NOT v_result.can_book THEN
        RAISE EXCEPTION 'Booking not available: %', v_result.reason;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger validate_booking_trigger already references this function;
-- replacing the function body is sufficient.
