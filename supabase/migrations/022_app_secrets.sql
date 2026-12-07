-- ============================================================
-- Migration 022: app_secrets — server-only encrypted secrets
-- ============================================================
-- Holds the Telegram bot token so an admin can replace it from /admin
-- (BotFather /revoke -> paste -> "Заменить") without touching Vercel.
-- The value is AES-256-GCM encrypted by the app with SECRETS_ENC_KEY (env),
-- so DB dumps/backups do not reveal the token. RLS on, no policies, no grants
-- for browser roles: only service_role (API routes) can read or write.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.app_secrets (
    key        TEXT PRIMARY KEY CHECK (key IN ('telegram_bot_token')),
    value_enc  TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL
);

ALTER TABLE public.app_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_secrets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Service role all app secrets" ON public.app_secrets;
CREATE POLICY "Service role all app secrets" ON public.app_secrets FOR ALL
    USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

REVOKE ALL ON public.app_secrets FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_secrets TO service_role;
