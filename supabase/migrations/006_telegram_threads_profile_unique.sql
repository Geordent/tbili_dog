-- ============================================
-- Migration: Unique index on telegram_threads.profile_id
-- ============================================
-- Guarantees at most one thread per linked profile, so the booking path's
-- `.eq('profile_id', ...).single()` lookup is unambiguous, and any future
-- upsert with onConflict: 'profile_id' is valid. Partial index allows many
-- rows with NULL profile_id (legacy / not-yet-linked records).
-- ============================================

CREATE UNIQUE INDEX IF NOT EXISTS idx_telegram_threads_profile_id_unique
    ON public.telegram_threads (profile_id)
    WHERE profile_id IS NOT NULL;
