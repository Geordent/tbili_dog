-- ============================================================
-- Migration 010: Business settings in DB (Epic 1 MVP)
-- Moves prices, discounts, capacity and contacts out of code so the
-- business can edit them via the web admin instead of a redeploy.
-- ============================================================

-- ------------------------------------------------------------
-- services: per-service price and minimum duration
-- (display names/descriptions stay in i18n message files)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.services (
    id            TEXT PRIMARY KEY CHECK (id IN ('hotel','daycare','grooming')),
    name_ru       TEXT NOT NULL,
    name_en       TEXT NOT NULL,
    description_ru TEXT,
    price_per_day NUMERIC(10,2) NOT NULL CHECK (price_per_day >= 0),
    min_days      INTEGER NOT NULL DEFAULT 1 CHECK (min_days >= 1),
    icon          TEXT,
    sort_order    INTEGER NOT NULL DEFAULT 0,
    active        BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at    TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO public.services (id, name_ru, name_en, description_ru, price_per_day, min_days, icon, sort_order)
VALUES
    ('hotel',    'Гостиница',        'Dog Hotel', 'Передержка с проживанием, 3 прогулки в день, питание', 50, 1, 'Home',     1),
    ('daycare',  'Дневной присмотр', 'Day Care',  'Присмотр с 9:00 до 19:00, игры, социализация',          30, 1, 'Sun',      2),
    ('grooming', 'Груминг',          'Grooming',  'Стрижка, мытьё, уход за когтями',                       80, 1, 'Scissors', 3)
ON CONFLICT (id) DO NOTHING;

-- ------------------------------------------------------------
-- app_settings: single-row table of global business settings
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_settings (
    id                  INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    week_discount       INTEGER NOT NULL DEFAULT 10 CHECK (week_discount BETWEEN 0 AND 100),
    second_pet_discount INTEGER NOT NULL DEFAULT 15 CHECK (second_pet_discount BETWEEN 0 AND 100),
    max_capacity        INTEGER NOT NULL DEFAULT 3 CHECK (max_capacity >= 1),
    max_per_owner       INTEGER NOT NULL DEFAULT 2 CHECK (max_per_owner >= 1),
    contact_phone       TEXT,
    contact_instagram   TEXT,
    contact_telegram    TEXT,
    updated_at          TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO public.app_settings (id, contact_phone, contact_instagram, contact_telegram)
VALUES (1, '+995 555 123 456', 'tbilidog', 'TbiliDogBot')
ON CONFLICT (id) DO NOTHING;

-- ------------------------------------------------------------
-- profiles.role for admin gating
-- ------------------------------------------------------------
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user'
    CHECK (role IN ('user','admin'));

-- ------------------------------------------------------------
-- RLS: prices/contacts are public (shown on the site); writes
-- only via service_role (the admin API uses the service key).
-- ------------------------------------------------------------
ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read services" ON public.services;
CREATE POLICY "Public read services" ON public.services FOR SELECT USING (true);
DROP POLICY IF EXISTS "Service role write services" ON public.services;
CREATE POLICY "Service role write services" ON public.services FOR ALL
    USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Public read settings" ON public.app_settings;
CREATE POLICY "Public read settings" ON public.app_settings FOR SELECT USING (true);
DROP POLICY IF EXISTS "Service role write settings" ON public.app_settings;
CREATE POLICY "Service role write settings" ON public.app_settings FOR ALL
    USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

GRANT SELECT ON public.services, public.app_settings TO anon, authenticated;
GRANT ALL ON public.services, public.app_settings TO service_role;

DROP TRIGGER IF EXISTS services_updated_at ON public.services;
CREATE TRIGGER services_updated_at BEFORE UPDATE ON public.services
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();
DROP TRIGGER IF EXISTS app_settings_updated_at ON public.app_settings;
CREATE TRIGGER app_settings_updated_at BEFORE UPDATE ON public.app_settings
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ------------------------------------------------------------
-- Make capacity DB-driven: availability functions now read
-- max_capacity / max_per_owner from app_settings (single source).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION check_booking_availability(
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
    SELECT max_capacity, max_per_owner
      INTO v_max_capacity, v_max_per_owner
      FROM app_settings WHERE id = 1;
    v_max_capacity  := COALESCE(v_max_capacity, 3);
    v_max_per_owner := COALESCE(v_max_per_owner, 2);
    v_min_available := v_max_capacity;

    v_current_date := p_start_date;
    WHILE v_current_date <= p_end_date LOOP
        SELECT COUNT(DISTINCT b.pet_id) INTO v_daily_count
        FROM bookings b
        WHERE b.status IN ('confirmed', 'pending')
          AND b.start_date <= v_current_date
          AND b.end_date >= v_current_date
          AND (p_exclude_booking_id IS NULL OR b.id != p_exclude_booking_id);

        IF p_user_id IS NOT NULL THEN
            SELECT COUNT(DISTINCT b.pet_id) INTO v_user_daily_count
            FROM bookings b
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
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION get_unavailable_dates(
    p_from_date DATE,
    p_to_date DATE
)
RETURNS TABLE (unavailable_date DATE, booked_count INTEGER) AS $$
DECLARE
    v_max_capacity INTEGER;
BEGIN
    SELECT max_capacity INTO v_max_capacity FROM app_settings WHERE id = 1;
    v_max_capacity := COALESCE(v_max_capacity, 3);

    RETURN QUERY
    WITH date_series AS (
        SELECT generate_series(p_from_date, p_to_date, '1 day'::INTERVAL)::DATE AS check_date
    ),
    booking_counts AS (
        SELECT ds.check_date, COUNT(DISTINCT b.pet_id) AS cnt
        FROM date_series ds
        LEFT JOIN bookings b ON
            b.status IN ('confirmed', 'pending')
            AND b.start_date <= ds.check_date
            AND b.end_date >= ds.check_date
        GROUP BY ds.check_date
    )
    SELECT check_date, cnt::INTEGER
    FROM booking_counts
    WHERE cnt >= v_max_capacity;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
