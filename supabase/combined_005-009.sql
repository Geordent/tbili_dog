-- ============================================================
-- TbiliDog — combined migrations 005–009
-- Convenience bundle for a one-shot run in the Supabase SQL Editor.
-- Idempotent: safe to run once on the live database.
--
-- This file duplicates migrations 005–009 verbatim so they can be applied
-- together. If you use the Supabase CLI (`supabase db push`), apply the
-- individual numbered files instead and ignore this bundle.
-- ============================================================

-- ============================================================
-- 005: Serialize booking validation (fix overbooking race)
-- Advisory lock prevents two concurrent transactions from both
-- booking the last free slot under READ COMMITTED.
-- ============================================================
CREATE OR REPLACE FUNCTION validate_booking()
RETURNS TRIGGER AS $$
DECLARE
    v_result RECORD;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('tbilidog_booking_validation'));

    SELECT * INTO v_result
    FROM check_booking_availability(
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
$$ LANGUAGE plpgsql;
-- (trigger validate_booking_trigger already references this function)

-- ============================================================
-- 006: Unique partial index on telegram_threads.profile_id
-- ============================================================
CREATE UNIQUE INDEX IF NOT EXISTS idx_telegram_threads_profile_id_unique
    ON public.telegram_threads (profile_id)
    WHERE profile_id IS NOT NULL;

-- ============================================================
-- 007: Expire stale pending bookings (>48h) to free capacity
-- ============================================================
CREATE OR REPLACE FUNCTION expire_stale_pending_bookings()
RETURNS INTEGER AS $$
DECLARE
    v_count INTEGER;
BEGIN
    UPDATE bookings
    SET status = 'cancelled'
    WHERE status = 'pending'
      AND created_at < NOW() - INTERVAL '48 hours';

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================
-- 008: One-time Telegram connect tokens + missing telegram_user_id
-- ============================================================
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS telegram_connect_token UUID;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS telegram_connect_expires_at TIMESTAMPTZ;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS telegram_user_id BIGINT;

CREATE INDEX IF NOT EXISTS idx_profiles_connect_token
    ON profiles (telegram_connect_token)
    WHERE telegram_connect_token IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_telegram_user_id
    ON profiles (telegram_user_id)
    WHERE telegram_user_id IS NOT NULL;

-- ============================================================
-- 009: Index telegram_threads.phone for suffix matching
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_telegram_threads_phone
    ON public.telegram_threads (phone)
    WHERE phone IS NOT NULL;

-- ============================================================
-- Done. Verify quickly:
--   SELECT proname FROM pg_proc
--     WHERE proname IN ('validate_booking','expire_stale_pending_bookings');
--   SELECT column_name FROM information_schema.columns
--     WHERE table_name='profiles'
--       AND column_name IN ('telegram_user_id','telegram_connect_token');
-- ============================================================
