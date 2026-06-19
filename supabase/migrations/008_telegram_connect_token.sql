-- ============================================
-- Migration: One-time Telegram connect tokens
-- ============================================
-- Previously the website linked Telegram by passing the raw Supabase auth user
-- id (a UUID) as the /start deep-link payload. Anyone who learned that UUID
-- (URL, screenshot, shared link) could attach their Telegram to the account and
-- receive its booking notifications. There was no expiry and the id is long-lived.
--
-- Instead we issue a short-lived, single-use token. The website generates a fresh
-- token (15 min TTL) when the user clicks "Connect Telegram"; the bot validates
-- it against this column and clears it after a successful link.
-- ============================================

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS telegram_connect_token UUID;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS telegram_connect_expires_at TIMESTAMPTZ;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS telegram_user_id BIGINT;

-- Fast lookup by token during /start (partial: only rows with a live token)
CREATE INDEX IF NOT EXISTS idx_profiles_connect_token
    ON profiles (telegram_connect_token)
    WHERE telegram_connect_token IS NOT NULL;

-- Lookup of profile by linked Telegram user
CREATE INDEX IF NOT EXISTS idx_profiles_telegram_user_id
    ON profiles (telegram_user_id)
    WHERE telegram_user_id IS NOT NULL;
