-- ============================================================
-- Migration 019: database hardening (follow-up to 018)
-- ============================================================
-- 1. Booking validation only when capacity can actually change.
--    validate_booking() ran on EVERY insert/update of bookings. After an admin
--    lowered max_capacity below the current load, any write on those days
--    failed: cancelling, rejecting, confirming a pending booking, editing a
--    note, and the expiry cron (one failing row rolled back the whole UPDATE).
--    Now the check runs only when a row starts holding capacity (insert or
--    re-activation) or changes the days / dog / owner it holds. Pending ->
--    confirmed already counted, so it is not re-checked.
--
-- 2. Range clamps inside the database. check_booking_availability() and
--    get_unavailable_dates() loop / generate one row per day; the API bounds
--    the range (lib/booking-dates.ts) but the functions were still callable
--    with any range. Clamp here too (defence in depth).
--
-- 3. Server-only RPCs. Revoke EXECUTE from PUBLIC/anon/authenticated on every
--    business function (the app calls them only through service_role).
--    Re-asserts 018 for the two it covered, so 019 is safe to apply alone.
--
-- 4. Pin search_path on every SECURITY DEFINER function (Supabase linter
--    0011 "function_search_path_mutable"): an unpinned search_path lets a
--    caller shadow tables/functions the definer-rights code resolves.
--
-- 5. profiles.phone becomes nullable. OAuth sign-ups have no phone; the code
--    inserted '' and, because phone is UNIQUE, every OAuth user after the first
--    failed to get a profile (prod error in /auth/callback). NULLs don't
--    collide under UNIQUE. Existing '' values become NULL.
--
-- Rollback: supabase/rollback/019_rollback.sql
-- Verify:   supabase/checks/019_verify.sql  (and tests/db/*.test.ts in CI)
-- ============================================================

-- 1. Trigger --------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_booking()
RETURNS TRIGGER AS $$
DECLARE
    v_result RECORD;
BEGIN
    -- Rows that do not hold capacity never need a check.
    IF COALESCE(NEW.status, '') NOT IN ('pending', 'confirmed') THEN
        RETURN NEW;
    END IF;

    -- Already holding capacity and the held days / dog / owner are unchanged
    -- (status pending->confirmed, price, notes, service...): nothing to check.
    IF TG_OP = 'UPDATE'
       AND COALESCE(OLD.status, '') IN ('pending', 'confirmed')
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

-- 2a. check_booking_availability: same logic as 010 + range guard --------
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

-- 2b. get_unavailable_dates: same logic as 010 + range guard -------------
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

-- 3 + 4. Pin search_path on the remaining definer functions ----------------
ALTER FUNCTION public.get_profile_id_by_auth()                 SET search_path = public, pg_temp;
ALTER FUNCTION public.expire_stale_pending_bookings()           SET search_path = public, pg_temp;
ALTER FUNCTION public.update_business_settings(JSONB, JSONB)    SET search_path = public, pg_temp;
ALTER FUNCTION public.update_updated_at()                       SET search_path = public, pg_temp;
ALTER FUNCTION public.update_telegram_threads_updated_at()      SET search_path = public, pg_temp;

-- Server-only RPCs (called by API routes / cron with service_role).
REVOKE ALL ON FUNCTION public.check_booking_availability(DATE, DATE, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_unavailable_dates(DATE, DATE)                  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_stale_pending_bookings()                    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_business_settings(JSONB, JSONB)             FROM PUBLIC, anon, authenticated;
-- Trigger functions are never called directly.
REVOKE ALL ON FUNCTION public.validate_booking()                                 FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.check_booking_availability(DATE, DATE, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_unavailable_dates(DATE, DATE)                  TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_stale_pending_bookings()                    TO service_role;
GRANT EXECUTE ON FUNCTION public.update_business_settings(JSONB, JSONB)             TO service_role;
GRANT EXECUTE ON FUNCTION public.validate_booking()                                 TO service_role;

-- 5. profiles.phone nullable ------------------------------------------------
ALTER TABLE public.profiles ALTER COLUMN phone DROP NOT NULL;
UPDATE public.profiles SET phone = NULL WHERE btrim(phone) = '';
