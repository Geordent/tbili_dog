-- ============================================================
-- Migration 026: home visits ("Присмотр у вас дома") and grooming do not
-- take a boarding place
-- ============================================================
-- Service 'daycare' is now a visit to the client's home, paid per hour.
-- The dog stays at its own home, so such bookings must not count toward
-- max_capacity or close days on the site. Grooming is a separate short
-- service and does not take a place either. Only bookings that include
-- boarding ('hotel') count, as service_type or inside service_types.
--
-- 1. bookings.visit_slots (JSONB, [{start,end}] "HH:MM") and
--    bookings.hours_per_day: the visit schedule of a home-visit booking.
-- 2. booking_takes_place(service_type, service_types): true for boarding.
-- 3. check_booking_availability / get_unavailable_dates count only
--    bookings that take a place.
-- 4. validate_booking: a booking that takes no place is only refused on days
--    closed by an admin; capacity and the per-owner limit apply to boarding.
--    Changing a booking into boarding (same dates) is re-checked.
--
-- Existing rows are not changed.
-- Rollback: supabase/rollback/026_rollback.sql
-- Verify:   supabase/checks/026_verify.sql
-- ============================================================

ALTER TABLE public.bookings
    ADD COLUMN IF NOT EXISTS visit_slots JSONB NULL,
    ADD COLUMN IF NOT EXISTS hours_per_day NUMERIC(4,1) NULL;
DO $$ BEGIN
    ALTER TABLE public.bookings ADD CONSTRAINT bookings_hours_per_day_ok
        CHECK (hours_per_day IS NULL OR (hours_per_day > 0 AND hours_per_day <= 18));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE OR REPLACE FUNCTION public.booking_takes_place(p_service_type TEXT, p_service_types JSONB)
RETURNS BOOLEAN AS $$
    SELECT COALESCE(p_service_type, '') = 'hotel'
        OR COALESCE(p_service_types, '[]'::jsonb) ? 'hotel';
$$ LANGUAGE sql IMMUTABLE
SET search_path = public, pg_temp;

-- 3a. Availability: only bookings that take a place -------------------------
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
          AND public.booking_takes_place(b.service_type, b.service_types)
          AND b.start_date <= v_current_date
          AND b.end_date >= v_current_date
          AND (p_exclude_booking_id IS NULL OR b.id != p_exclude_booking_id);

        IF p_user_id IS NOT NULL THEN
            SELECT COUNT(DISTINCT b.pet_id) INTO v_user_daily_count
            FROM public.bookings b
            WHERE b.user_id = p_user_id
              AND b.status = 'confirmed'
              AND public.booking_takes_place(b.service_type, b.service_types)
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

-- 3b. Calendar: full days by boarding bookings, plus closed days -----------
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
            AND public.booking_takes_place(b.service_type, b.service_types)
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

-- 4. Trigger ------------------------------------------------------------------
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

REVOKE ALL ON FUNCTION public.booking_takes_place(TEXT, JSONB)                   FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_booking_availability(DATE, DATE, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_unavailable_dates(DATE, DATE)                  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_booking()                                 FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.booking_takes_place(TEXT, JSONB)                   TO service_role;
GRANT EXECUTE ON FUNCTION public.check_booking_availability(DATE, DATE, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_unavailable_dates(DATE, DATE)                  TO service_role;
GRANT EXECUTE ON FUNCTION public.validate_booking()                                 TO service_role;

-- 5. The service row itself: new name / description (display texts on the
--    site come from messages/*.json; this keeps the DB consistent). The price
--    (now per hour) and the minimum (now hours per day) are set by the admin.
UPDATE public.services
   SET name_ru = 'Присмотр у вас дома',
       name_en = 'Pet sitting at your home',
       description_ru = 'Приедем к вам домой: покормим, погуляем, поиграем. Оплата почасовая'
 WHERE id = 'daycare';

-- 6. Minimum length of one home visit, set in /admin (default 1 hour).
--    The settings RPC learns the field; COALESCE keeps the value when an
--    older client omits it. Same signature, so the grants stay.
ALTER TABLE public.services
    ADD COLUMN IF NOT EXISTS min_visit_minutes INTEGER NOT NULL DEFAULT 60;
DO $$ BEGIN
    ALTER TABLE public.services ADD CONSTRAINT services_min_visit_minutes_ok
        CHECK (min_visit_minutes BETWEEN 30 AND 600 AND min_visit_minutes % 30 = 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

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
            price_from       = COALESCE((svc->>'price_from')::BOOLEAN, price_from),
            min_visit_minutes = COALESCE((svc->>'min_visit_minutes')::INTEGER, min_visit_minutes)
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
