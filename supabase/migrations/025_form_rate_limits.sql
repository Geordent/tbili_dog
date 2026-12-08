-- ============================================================
-- Migration 025: rate limits for public booking forms, kept in the database
-- ============================================================
-- /api/leads and /api/bookings limited submissions with an in-memory LRU per
-- serverless instance. Vercel runs many short-lived instances, so the limit
-- barely worked and a script could flood the admin chat with requests.
--
-- form_submissions keeps one row per accepted submission (kind, hashed IP,
-- normalized phone). register_form_submission() checks the last hour under an
-- advisory lock and either records the submission ('ok') or refuses it
-- ('phone_limit' / 'ip_limit'). Rows older than 7 days are deleted on the way.
--
-- The IP is stored only as a salted hash computed by the app server.
-- Server-only: RLS forced, no browser grants, RPC for service_role only.
--
-- Rollback: supabase/rollback/025_rollback.sql
-- Verify:   supabase/checks/025_verify.sql
-- ============================================================

CREATE TABLE IF NOT EXISTS public.form_submissions (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kind       TEXT NOT NULL CHECK (kind IN ('lead', 'booking')),
    ip_hash    TEXT NULL CHECK (ip_hash IS NULL OR char_length(ip_hash) <= 128),
    phone      TEXT NULL CHECK (phone IS NULL OR char_length(phone) <= 32),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_form_submissions_phone ON public.form_submissions (phone, created_at);
CREATE INDEX IF NOT EXISTS idx_form_submissions_ip    ON public.form_submissions (ip_hash, created_at);
CREATE INDEX IF NOT EXISTS idx_form_submissions_time  ON public.form_submissions (created_at);

ALTER TABLE public.form_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.form_submissions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Service role all form submissions" ON public.form_submissions;
CREATE POLICY "Service role all form submissions" ON public.form_submissions FOR ALL
    USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');
REVOKE ALL ON public.form_submissions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.form_submissions TO service_role;

CREATE OR REPLACE FUNCTION public.register_form_submission(
    p_kind          TEXT,
    p_ip_hash       TEXT,
    p_phone         TEXT,
    p_max_per_phone INTEGER DEFAULT 3,
    p_max_per_ip    INTEGER DEFAULT 10
)
RETURNS TEXT AS $$
DECLARE
    v_since TIMESTAMPTZ := NOW() - INTERVAL '1 hour';
    v_count INTEGER;
BEGIN
    IF p_kind NOT IN ('lead', 'booking') THEN
        RAISE EXCEPTION 'register_form_submission: unknown kind %', p_kind USING ERRCODE = '22023';
    END IF;

    -- Serialize concurrent submissions so a burst cannot slip past the count.
    PERFORM pg_advisory_xact_lock(hashtext('tbilidog_form_rate_limit'));

    IF p_phone IS NOT NULL AND p_phone <> '' THEN
        SELECT COUNT(*) INTO v_count FROM public.form_submissions
        WHERE phone = p_phone AND created_at > v_since;
        IF v_count >= p_max_per_phone THEN
            RETURN 'phone_limit';
        END IF;
    END IF;

    IF p_ip_hash IS NOT NULL AND p_ip_hash <> '' THEN
        SELECT COUNT(*) INTO v_count FROM public.form_submissions
        WHERE ip_hash = p_ip_hash AND created_at > v_since;
        IF v_count >= p_max_per_ip THEN
            RETURN 'ip_limit';
        END IF;
    END IF;

    INSERT INTO public.form_submissions (kind, ip_hash, phone)
    VALUES (p_kind, NULLIF(p_ip_hash, ''), NULLIF(p_phone, ''));

    -- Housekeeping: nothing older than a week is needed.
    DELETE FROM public.form_submissions WHERE created_at < NOW() - INTERVAL '7 days';

    RETURN 'ok';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.register_form_submission(TEXT, TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_form_submission(TEXT, TEXT, TEXT, INTEGER, INTEGER) TO service_role;
