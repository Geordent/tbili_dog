-- Rollback for 019. Restores pre-019 behaviour (trigger checks every write,
-- RPCs executable by API roles, no range guard, phone NOT NULL).
-- WARNING: step 5 fails if any profile has phone NULL — give those a unique
-- placeholder first or keep the column nullable.

CREATE OR REPLACE FUNCTION public.validate_booking()
RETURNS TRIGGER AS $$
DECLARE
    v_result RECORD;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('tbilidog_booking_validation'));
    SELECT * INTO v_result
    FROM check_booking_availability(
        NEW.start_date, NEW.end_date, NEW.user_id,
        CASE WHEN TG_OP = 'UPDATE' THEN OLD.id ELSE NULL END
    );
    IF NOT v_result.can_book THEN
        RAISE EXCEPTION 'Booking not available: %', v_result.reason;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

GRANT EXECUTE ON FUNCTION public.check_booking_availability(DATE, DATE, UUID, UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_unavailable_dates(DATE, DATE)                  TO anon, authenticated;
-- (update_business_settings / expire_stale_pending_bookings stay locked as per 018.)

-- Range guards and pinned search_path are harmless and are left in place.

-- ALTER TABLE public.profiles ALTER COLUMN phone SET NOT NULL;
