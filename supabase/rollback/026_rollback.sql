-- Rollback for migration 026: every booking takes a place again (024 rules).
-- Restores check_booking_availability, get_unavailable_dates and
-- validate_booking from 024 and drops booking_takes_place(). The new columns
-- visit_slots / hours_per_day are kept (they hold data and harm nothing).
-- Run in SQL Editor inside begin; ... commit;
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

DROP FUNCTION IF EXISTS public.booking_takes_place(TEXT, JSONB);

-- settings RPC as in 020 (without min_visit_minutes); the column is kept.
CREATE OR REPLACE FUNCTION public.update_business_settings(
    p_services JSONB,
    p_settings JSONB
)
RETURNS VOID AS $$
DECLARE
    svc JSONB;
BEGIN
    FOR svc IN SELECT jsonb_array_elements(p_services)
    LOOP
        UPDATE public.services SET
            price_per_day    = (svc->>'price_per_day')::NUMERIC,
            min_days         = (svc->>'min_days')::INTEGER,
            active           = (svc->>'active')::BOOLEAN,
            price_on_request = (svc->>'price_on_request')::BOOLEAN,
            price_from       = COALESCE((svc->>'price_from')::BOOLEAN, price_from)
        WHERE id = svc->>'id';
    END LOOP;

    UPDATE public.app_settings SET
        week_discount       = (p_settings->>'week_discount')::INTEGER,
        second_pet_discount = (p_settings->>'second_pet_discount')::INTEGER,
        max_capacity        = (p_settings->>'max_capacity')::INTEGER,
        max_per_owner       = (p_settings->>'max_per_owner')::INTEGER,
        contact_phone       = p_settings->>'contact_phone',
        contact_instagram   = p_settings->>'contact_instagram',
        contact_telegram    = p_settings->>'contact_telegram',
        pricing_mode        = p_settings->>'pricing_mode',
        announcement        = p_settings->>'announcement'
    WHERE id = 1;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp;
