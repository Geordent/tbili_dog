-- ============================================
-- Migration: Create telegram_threads table
-- Links Telegram users with Forum Topics
-- ============================================

-- Create the table
CREATE TABLE IF NOT EXISTS public.telegram_threads (
    telegram_user_id BIGINT PRIMARY KEY,
    thread_id INTEGER NOT NULL,
    username TEXT,
    first_name TEXT NOT NULL,
    last_name TEXT,
    phone TEXT,
    profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Add columns if table already exists (for existing deployments)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'telegram_threads' AND column_name = 'phone') THEN
        ALTER TABLE public.telegram_threads ADD COLUMN phone TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'telegram_threads' AND column_name = 'profile_id') THEN
        ALTER TABLE public.telegram_threads ADD COLUMN profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;
    END IF;
END $$;

-- Add comments for documentation
COMMENT ON TABLE public.telegram_threads IS 'Links Telegram users with Forum Topics for support chat';
COMMENT ON COLUMN public.telegram_threads.telegram_user_id IS 'Telegram user ID (primary key)';
COMMENT ON COLUMN public.telegram_threads.thread_id IS 'Forum topic/thread ID in admin group';
COMMENT ON COLUMN public.telegram_threads.username IS 'Cached Telegram username (without @)';
COMMENT ON COLUMN public.telegram_threads.first_name IS 'Cached Telegram first name';
COMMENT ON COLUMN public.telegram_threads.last_name IS 'Cached Telegram last name';

-- Create index on thread_id for reverse lookups (admin replying)
CREATE INDEX IF NOT EXISTS idx_telegram_threads_thread_id
    ON public.telegram_threads(thread_id);

-- Create updated_at trigger
CREATE OR REPLACE FUNCTION public.update_telegram_threads_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS telegram_threads_updated_at ON public.telegram_threads;
CREATE TRIGGER telegram_threads_updated_at
    BEFORE UPDATE ON public.telegram_threads
    FOR EACH ROW
    EXECUTE FUNCTION public.update_telegram_threads_updated_at();

-- Enable RLS (but allow service role to bypass)
ALTER TABLE public.telegram_threads ENABLE ROW LEVEL SECURITY;

-- Policy: Only service role can access (no public access)
CREATE POLICY "Service role full access" ON public.telegram_threads
    FOR ALL
    USING (auth.role() = 'service_role')
    WITH CHECK (auth.role() = 'service_role');

-- Grant permissions
GRANT ALL ON public.telegram_threads TO service_role;
GRANT SELECT ON public.telegram_threads TO authenticated;
