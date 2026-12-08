-- ============================================================
-- Migration 024: only CONFIRMED bookings take a place
-- ============================================================
-- Decision (owner, 2026-12-08): booking requests of any kind (guest leads,
-- site form, bot) must not change date availability. A day becomes busy only
-- when an admin confirms a booking.
--
-- 1. check_booking_availability() and get_unavailable_dates() count only
--    status = 'confirmed' (was: 'pending' + 'confirmed'). The per-owner limit
--    also counts only confirmed bookings.
-- 2. validate_booking() now re-checks capacity when a booking BECOMES
--    confirmed (pending -> confirmed, or a revived row inserted/updated as
--    confirmed). A new or edited request (pending) is still refused on days
--    that are already full or closed, so nobody can ask for a day that the
--    calendar shows as taken. Edits that do not add a place (notes, price,
--    cancel, reject, confirmed -> confirmed with the same days) are never
--    blocked, as in 019.
-- 3. expire_stale_pending_bookings(): the 48h rule is dropped (a request holds
--    nothing, so there is nothing to free). A request is still closed once
--    its start day has passed (017).
--
-- Existing rows are not changed. After this migration pending requests simply
-- stop counting; days that were "full" only because of requests open up.
--
-- Rollback: supabase/rollback/024_rollback.sql
-- Verify:   supabase/checks/024_verify.sql
-- ============================================================

-- 1a. Availability check: confirmed only (closed days from 023 kept) -------
CREATE OR REPLACE FUNCTION public.check_booking_availability(
    p_start_date DATE,
    p_end_date DATE,
    p_user_id UUID,
    p_exclude_booking_id UUID DEFAULT NULL
)
RETURNS TABLE (
    can_book BOOLEAN,
    reason TEXT,
    available_spots INTEGER,
    user_bookings_count INTEGER
) AS $$
DECLARE
    v_max_capacity INTEGER;
    v_max_per_owner INTEGER;
    v_current_date DATE;
    v_daily_count INTEGER;
    v_user_daily_count INTEGER;
    v_min_available INTEGER;
    v_max_user_bookings INTEGER := 0;
BEGIN
    IF p_start_date IS NULL OR p_end_date IS NULL OR p_end_date < p_start_date THEN
        RETURN QUERY SELECT FALSE, 'Некорректный диапазон дат'::TEXT, 0, 0;
        RETURN;
    END IF;
    -- App caps a stay at 180 days; 366 is a generous DB-side safety net.
    IF p_end_date - p_start_date > 366 THEN
        RETURN QUERY SELECT FALSE, 'Слишком длинный период'::TEXT, 0, 0;
        RETURN;
    END IF;

    SELECT max_capacity, max_per_owner
      INTO v_max_capacity, v_max_per_owner
      FROM public.app_settings WHERE id = 1;
    v_max_capacity  := COALESCE(v_max_capacity, 3);
    v_max_per_owner := COALESCE(v_max_per_owner, 2);
    v_min_available := v_max_capacity;

    v_current_date := p_start_date;
    WHILE v_current_date <= p_end_date LOOP
        -- Days closed by an admin (day off, holiday): nothing can be booked.
        IF EXISTS (
            SELECT 1 FROM public.blocked_dates bd
            WHERE v_current_date BETWEEN bd.start_date AND bd.end_date
        ) THEN
            RETURN QUERY SELECT FALSE,
                'На дату ' || v_current_date::TEXT || ' приём закрыт'::TEXT,
                0, v_max_user_bookings;
            RETURN;
        END IF;

        -- Only confirmed bookings take a place (requests do not).
        SELECT COUNT(DISTINCT b.pet_id) INTO v_daily_count
        FROM public.bookings b
        WHERE b.status = 'confirmed'
          AND b.start_date <= v_current_date
          AND b.end_date >= v_current_date
          AND (p_exclude_booking_id IS NULL OR b.id != p_exclude_booking_id);

        IF p_user_id IS NOT NULL THEN
            SELECT COUNT(DISTINCT b.pet_id) INTO v_user_daily_count
            FROM public.bookings b
            WHERE b.user_id = p_user_id
              AND b.status = 'confirmed'
              AND b.start_date <= v_current_date
              AND b.end_date >= v_current_date
              AND (p_exclude_booking_id IS NULL OR b.id != p_exclude_booking_id);
        ELSE
            v_user_daily_count := 0;
        END IF;

        IF (v_max_capacity - v_daily_count) < v_min_available THEN
            v_min_available := v_max_capacity - v_daily_count;
        END IF;
        IF v_user_daily_count > v_max_user_bookings THEN
            v_max_user_bookings := v_user_daily_count;
        END IF;

        IF v_daily_count >= v_max_capacity THEN
            RETURN QUERY SELECT FALSE,
                'На дату ' || v_current_date::TEXT || ' все места заняты'::TEXT,
                0, v_max_user_bookings;
            RETURN;
        END IF;

        IF p_user_id IS NOT NULL AND v_user_daily_count >= v_max_per_owner THEN
            RETURN QUERY SELECT FALSE,
                'Вы уже забронировали максимум (' || v_max_per_owner || ') питомцев на ' || v_current_date::TEXT,
                v_min_available, v_max_user_bookings;
            RETURN;
        END IF;

        v_current_date := v_current_date + INTERVAL '1 day';
    END LOOP;

    RETURN QUERY SELECT TRUE, 'Бронирование доступно'::TEXT, v_min_available, v_max_user_bookings;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp;

-- 1b. Calendar: full days (confirmed only) plus closed days ---------------
CREATE OR REPLACE FUNCTION public.get_unavailable_dates(
    p_from_date DATE,
    p_to_date DATE
)
RETURNS TABLE (unavailable_date DATE, booked_count INTEGER) AS $$
DECLARE
    v_max_capacity INTEGER;
BEGIN
    IF p_from_date IS NULL OR p_to_date IS NULL OR p_to_date < p_from_date
       OR p_to_date - p_from_date > 400 THEN
        RAISE EXCEPTION 'get_unavailable_dates: invalid or too large range (max 400 days)'
            USING ERRCODE = '22023';
    END IF;

    SELECT max_capacity INTO v_max_capacity FROM public.app_settings WHERE id = 1;
    v_max_capacity := COALESCE(v_max_capacity, 3);

    RETURN QUERY
    WITH date_series AS (
        SELECT generate_series(p_from_date, p_to_date, '1 day'::INTERVAL)::DATE AS check_date
    ),
    booking_counts AS (
        SELECT ds.check_date, COUNT(DISTINCT b.pet_id) AS cnt
        FROM date_series ds
        LEFT JOIN public.bookings b ON
            b.status = 'confirmed'
            AND b.start_date <= ds.check_date
            AND b.end_date >= ds.check_date
        GROUP BY ds.check_date
    )
    SELECT bc.check_date, bc.cnt::INTEGER
    FROM booking_counts bc
    WHERE bc.cnt >= v_max_capacity
       OR EXISTS (
            SELECT 1 FROM public.blocked_dates bd
            WHERE bc.check_date BETWEEN bd.start_date AND bd.end_date
       );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp;

-- 2. Trigger: re-check when a booking becomes confirmed -------------------
CREATE OR REPLACE FUNCTION public.validate_booking()
RETURNS TRIGGER AS $$
DECLARE
    v_result RECORD;
BEGIN
    -- Cancelled / rejected / completed rows never need a check.
    IF COALESCE(NEW.status, '') NOT IN ('pending', 'confirmed') THEN
        RETURN NEW;
    END IF;

    -- Same days / dog / owner and the row does not start taking a place
    -- (notes, price, service, confirmed -> confirmed, confirmed -> pending,
    -- pending -> pending): nothing to check. pending -> confirmed IS checked:
    -- a request did not hold the place, so the days may have filled up.
    IF TG_OP = 'UPDATE'
       AND COALESCE(OLD.status, '') IN ('pending', 'confirmed')
       AND NOT (NEW.status = 'confirmed' AND OLD.status <> 'confirmed')
       AND NEW.start_date = OLD.start_date
       AND NEW.end_date   = OLD.end_date
       AND NEW.pet_id     = OLD.pet_id
       AND NEW.user_id    = OLD.user_id THEN
        RETURN NEW;
    END IF;

    -- Serialize capacity checks (see 005) to prevent the overbooking race.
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

-- 3. Expiry: only requests whose start day has passed ---------------------
CREATE OR REPLACE FUNCTION public.expire_stale_pending_bookings()
RETURNS INTEGER AS $$
DECLARE
    v_count INTEGER;
BEGIN
    UPDATE public.bookings
    SET status = 'cancelled'
    WHERE status = 'pending'
      AND start_date < CURRENT_DATE;

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp;

-- Same privileges as in 019 (CREATE OR REPLACE keeps them; restated for clarity).
REVOKE ALL ON FUNCTION public.check_booking_availability(DATE, DATE, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_unavailable_dates(DATE, DATE)                  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_stale_pending_bookings()                    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_booking()                                 FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_booking_availability(DATE, DATE, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_unavailable_dates(DATE, DATE)                  TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_stale_pending_bookings()                    TO service_role;
GRANT EXECUTE ON FUNCTION public.validate_booking()                                 TO service_role;
