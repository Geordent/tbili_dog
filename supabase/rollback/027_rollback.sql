-- Rollback for migration 027: a confirmed home visit no longer closes the day
-- for other home visits (026 rules). Restores validate_booking from 026 and
-- drops home_visit_conflict(). Bookings are not changed.
-- Run in SQL Editor inside begin; ... commit;
CREATE OR REPLACE FUNCTION public.validate_booking()
RETURNS TRIGGER AS $$
DECLARE
    v_result RECORD;
    v_new_place BOOLEAN;
    v_old_place BOOLEAN;
    v_day DATE;
BEGIN
    -- Cancelled / rejected / completed rows never need a check.
    IF COALESCE(NEW.status, '') NOT IN ('pending', 'confirmed') THEN
        RETURN NEW;
    END IF;

    v_new_place := public.booking_takes_place(NEW.service_type, NEW.service_types);
    v_old_place := TG_OP = 'UPDATE' AND public.booking_takes_place(OLD.service_type, OLD.service_types);

    -- Same days / dog / owner, same kind of service and the row does not
    -- start taking a place (notes, price, confirmed -> confirmed, ...):
    -- nothing to check. pending -> confirmed of a boarding booking IS checked.
    IF TG_OP = 'UPDATE'
       AND COALESCE(OLD.status, '') IN ('pending', 'confirmed')
       AND NOT (NEW.status = 'confirmed' AND OLD.status <> 'confirmed')
       AND v_new_place = v_old_place
       AND NEW.start_date = OLD.start_date
       AND NEW.end_date   = OLD.end_date
       AND NEW.pet_id     = OLD.pet_id
       AND NEW.user_id    = OLD.user_id THEN
        RETURN NEW;
    END IF;

    -- Home visits / grooming: no capacity, only days closed by an admin.
    IF NOT v_new_place THEN
        IF NEW.end_date < NEW.start_date OR NEW.end_date - NEW.start_date > 366 THEN
            RAISE EXCEPTION 'Booking not available: Некорректный диапазон дат';
        END IF;
        SELECT d::date INTO v_day
        FROM generate_series(NEW.start_date, NEW.end_date, '1 day'::interval) d
        WHERE EXISTS (
            SELECT 1 FROM public.blocked_dates bd
            WHERE d::date BETWEEN bd.start_date AND bd.end_date
        )
        ORDER BY d
        LIMIT 1;
        IF v_day IS NOT NULL THEN
            RAISE EXCEPTION 'Booking not available: На дату % приём закрыт', v_day;
        END IF;
        RETURN NEW;
    END IF;

    -- Boarding: serialize capacity checks (see 005) against the race.
    PERFORM pg_advisory_xact_lock(hashtext('tbilidog_booking_validation'));

    SELECT * INTO v_result
    FROM public.check_booking_availability(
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
$$ LANGUAGE plpgsql
SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.validate_booking() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validate_booking() TO service_role;

DROP FUNCTION IF EXISTS public.home_visit_conflict(DATE, DATE, JSONB, UUID);
DROP FUNCTION IF EXISTS public.min_to_hhmm(INTEGER);
DROP FUNCTION IF EXISTS public.hhmm_to_min(TEXT);
