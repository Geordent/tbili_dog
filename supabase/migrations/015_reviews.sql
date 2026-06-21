-- ============================================================
-- Migration 015: Client reviews (testimonials)
--   Admin-managed reviews shown in a carousel on the landing page.
--   Copied from Google/Yandex maps by the admin (no external API).
-- ============================================================

CREATE TABLE IF NOT EXISTS public.reviews (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    author      TEXT NOT NULL,
    text        TEXT NOT NULL,
    rating      INTEGER NOT NULL DEFAULT 5 CHECK (rating BETWEEN 1 AND 5),
    source      TEXT,                       -- 'google' | 'yandex' | 'manual'
    sort_order  INTEGER NOT NULL DEFAULT 0,
    active      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reviews_active_order ON public.reviews(active, sort_order);

-- Reviews are public content; writes only via the service role (admin API).
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read reviews" ON public.reviews;
CREATE POLICY "Public read reviews" ON public.reviews FOR SELECT USING (true);

DROP POLICY IF EXISTS "Service role write reviews" ON public.reviews;
CREATE POLICY "Service role write reviews" ON public.reviews FOR ALL
    USING (auth.role() = 'service_role')
    WITH CHECK (auth.role() = 'service_role');

GRANT SELECT ON public.reviews TO anon, authenticated;
GRANT ALL ON public.reviews TO service_role;
