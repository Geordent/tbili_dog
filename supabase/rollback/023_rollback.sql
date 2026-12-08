-- Rollback of migration 023: restores the 019 versions of the two functions and drops blocked_dates.
-- Closed days are lost (admin would have to close them again after re-applying 023).
BEGIN;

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
            b.status IN ('confirmed', 'pending')
            AND b.start_date <= ds.check_date
            AND b.end_date >= ds.check_date
        GROUP BY ds.check_date
    )
    SELECT check_date, cnt::INTEGER
    FROM booking_counts
    WHERE cnt >= v_max_capacity;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp;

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
        SELECT COUNT(DISTINCT b.pet_id) INTO v_daily_count
        FROM public.bookings b
        WHERE b.status IN ('confirmed', 'pending')
          AND b.start_date <= v_current_date
          AND b.end_date >= v_current_date
          AND (p_exclude_booking_id IS NULL OR b.id != p_exclude_booking_id);

        IF p_user_id IS NOT NULL THEN
            SELECT COUNT(DISTINCT b.pet_id) INTO v_user_daily_count
            FROM public.bookings b
            WHERE b.user_id = p_user_id
              AND b.status IN ('confirmed', 'pending')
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

DROP TABLE IF EXISTS public.blocked_dates;

REVOKE ALL ON FUNCTION public.check_booking_availability(DATE, DATE, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_unavailable_dates(DATE, DATE)                  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_booking_availability(DATE, DATE, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_unavailable_dates(DATE, DATE)                  TO service_role;

COMMIT;
