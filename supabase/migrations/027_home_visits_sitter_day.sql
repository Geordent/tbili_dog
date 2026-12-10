-- ============================================================
-- Migration 027: one confirmed home visit per day
-- ============================================================
-- Owner's rule (2026-12-10) for "Присмотр у вас дома" (service 'daycare'):
--   * clients may send any number of home-visit requests for a day; they
--     wait for the admin, who confirms the one that suits and rejects the
--     rest with a standard reason;
--   * once a day has a CONFIRMED home visit, a new home-visit request that
--     touches that day is refused at once, and another one cannot be
--     confirmed for it.
-- Boarding has nothing to do with it (rules of 024 / 026 unchanged).
-- The visit-time rules inside one booking stay in the app
-- (src/lib/visit-slots.ts).
--
-- 1. home_visit_conflict(start, end, slots, exclude_id) -> reason or NULL.
-- 2. validate_booking: home visits are checked with it after the closed-day
--    check (026); a change of visit_slots is re-checked too.
-- Existing rows are not changed. Safe to run again (CREATE OR REPLACE).
-- Rollback: supabase/rollback/027_rollback.sql
-- Verify:   supabase/checks/027_verify.sql
-- ============================================================

-- Helpers from an earlier draft of this migration are not needed.
DROP FUNCTION IF EXISTS public.min_to_hhmm(INTEGER);
DROP FUNCTION IF EXISTS public.hhmm_to_min(TEXT);

CREATE OR REPLACE FUNCTION public.home_visit_conflict(
    p_start_date DATE,
    p_end_date DATE,
    p_slots JSONB,
    p_exclude_booking_id UUID DEFAULT NULL
)
RETURNS TEXT AS $$
DECLARE
    v_day DATE;
BEGIN
    IF p_slots IS NULL OR p_start_date IS NULL OR p_end_date IS NULL
       OR p_end_date < p_start_date OR p_end_date - p_start_date > 366 THEN
        RETURN NULL;
    END IF;

    -- first day of the range that already has a confirmed home visit
    SELECT d::date INTO v_day
    FROM generate_series(p_start_date, p_end_date, '1 day'::interval) d
    WHERE EXISTS (
        SELECT 1 FROM public.bookings b
        WHERE b.status = 'confirmed'
          AND b.visit_slots IS NOT NULL
          AND (b.service_type = 'daycare' OR COALESCE(b.service_types, '[]'::jsonb) ? 'daycare')
          AND NOT public.booking_takes_place(b.service_type, b.service_types)
          AND d::date BETWEEN b.start_date AND b.end_date
          AND (p_exclude_booking_id IS NULL OR b.id <> p_exclude_booking_id)
    )
    ORDER BY d
    LIMIT 1;

    IF v_day IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN 'На дату ' || v_day::TEXT || ' ситтер уже занят у другого клиента. Выберите другой день';
END;
$$ LANGUAGE plpgsql STABLE
SET search_path = public, pg_temp;

-- 2. Trigger: 026 + sitter-day check for home visits ------------------------
CREATE OR REPLACE FUNCTION public.validate_booking()
RETURNS TRIGGER AS $$
DECLARE
    v_result RECORD;
    v_new_place BOOLEAN;
    v_old_place BOOLEAN;
    v_day DATE;
    v_conflict TEXT;
BEGIN
    -- Cancelled / rejected / completed rows never need a check.
    IF COALESCE(NEW.status, '') NOT IN ('pending', 'confirmed') THEN
        RETURN NEW;
    END IF;

    v_new_place := public.booking_takes_place(NEW.service_type, NEW.service_types);
    v_old_place := TG_OP = 'UPDATE' AND public.booking_takes_place(OLD.service_type, OLD.service_types);

    -- Same days / dog / owner / visit times, same kind of service and the row
    -- does not become confirmed (notes, price, ...): nothing to check.
    IF TG_OP = 'UPDATE'
       AND COALESCE(OLD.status, '') IN ('pending', 'confirmed')
       AND NOT (NEW.status = 'confirmed' AND OLD.status <> 'confirmed')
       AND v_new_place = v_old_place
       AND NEW.start_date = OLD.start_date
       AND NEW.end_date   = OLD.end_date
       AND NEW.pet_id     = OLD.pet_id
       AND NEW.user_id    = OLD.user_id
       AND NEW.visit_slots IS NOT DISTINCT FROM OLD.visit_slots THEN
        RETURN NEW;
    END IF;

    -- Home visits / grooming: no capacity; closed days, then (home visits)
    -- one confirmed home visit per day.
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

        IF NEW.visit_slots IS NOT NULL
           AND (NEW.service_type = 'daycare' OR COALESCE(NEW.service_types, '[]'::jsonb) ? 'daycare') THEN
            -- serialize with other confirmations (two admins, double tap)
            PERFORM pg_advisory_xact_lock(hashtext('tbilidog_booking_validation'));
            v_conflict := public.home_visit_conflict(
                NEW.start_date, NEW.end_date, NEW.visit_slots,
                CASE WHEN TG_OP = 'UPDATE' THEN OLD.id ELSE NULL END
            );
            IF v_conflict IS NOT NULL THEN
                RAISE EXCEPTION 'Booking not available: %', v_conflict;
            END IF;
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

REVOKE ALL ON FUNCTION public.home_visit_conflict(DATE, DATE, JSONB, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_booking()                           FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.home_visit_conflict(DATE, DATE, JSONB, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.validate_booking()                           TO service_role;
