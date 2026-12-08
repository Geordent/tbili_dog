-- ============================================================
-- Migration 023: blocked_dates — days an admin closes for everyone
-- ============================================================
-- Use case: day off, holiday, vacation. The calendar on the site shows those
-- days as unavailable and NO booking can start on / span them (site, bot,
-- admin form: all go through check_booking_availability via the
-- validate_booking trigger), until an admin reopens the days.
--
-- Existing bookings inside a newly closed range are left untouched: the
-- trigger only re-checks rows whose days / dog / owner change (see 019).
-- Closing days never fails because of existing bookings.
--
-- Whole days, all services, one optional private reason (admin only).
-- Server-only table: RLS on, no browser grants (service_role writes via the
-- admin API).
--
-- Rollback: supabase/rollback/023_rollback.sql
-- Verify:   supabase/checks/023_verify.sql
-- ============================================================

CREATE TABLE IF NOT EXISTS public.blocked_dates (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    start_date DATE NOT NULL,
    end_date   DATE NOT NULL,
    reason     TEXT NOT NULL DEFAULT '' CHECK (char_length(reason) <= 200),
    created_by UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT blocked_dates_range_ok CHECK (end_date >= start_date AND end_date - start_date <= 366)
);

CREATE INDEX IF NOT EXISTS idx_blocked_dates_range ON public.blocked_dates (start_date, end_date);

ALTER TABLE public.blocked_dates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blocked_dates FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Service role all blocked dates" ON public.blocked_dates;
CREATE POLICY "Service role all blocked dates" ON public.blocked_dates FOR ALL
    USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');
REVOKE ALL ON public.blocked_dates FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.blocked_dates TO service_role;

-- get_unavailable_dates: capacity-full days PLUS closed days -----------------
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

-- check_booking_availability: refuse any range that touches a closed day ------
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

-- Same privileges as in 019 (CREATE OR REPLACE keeps them; restated for clarity).
REVOKE ALL ON FUNCTION public.check_booking_availability(DATE, DATE, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_unavailable_dates(DATE, DATE)                  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_booking_availability(DATE, DATE, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_unavailable_dates(DATE, DATE)                  TO service_role;
