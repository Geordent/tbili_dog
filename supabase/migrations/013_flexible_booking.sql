-- ============================================================
-- Migration 013: Flexible booking
--   1) Negotiable price  — global mode + per-service flag
--   2) Composite orders   — multiple services per request
--   3) Public leads       — requests from unauthenticated visitors
-- ============================================================

-- ------------------------------------------------------------
-- 1. Negotiable price
-- ------------------------------------------------------------

-- Global pricing mode: 'fixed' shows calculated prices, 'on_request' hides
-- them and lets the client just leave a request ("price by agreement").
ALTER TABLE public.app_settings
    ADD COLUMN IF NOT EXISTS pricing_mode TEXT NOT NULL DEFAULT 'fixed'
    CHECK (pricing_mode IN ('fixed', 'on_request'));

-- Per-service flag: this specific service is always price-on-request even when
-- the global mode is 'fixed'. Effective rule = global on_request OR this flag.
ALTER TABLE public.services
    ADD COLUMN IF NOT EXISTS price_on_request BOOLEAN NOT NULL DEFAULT FALSE;

-- ------------------------------------------------------------
-- 2. Composite orders: an array of selected service ids.
--    `service_type` (singular) is kept as the primary service for backward
--    compatibility with existing rows, stats and the availability functions.
-- ------------------------------------------------------------
ALTER TABLE public.bookings
    ADD COLUMN IF NOT EXISTS service_types JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Backfill existing rows: primary service becomes a single-item array.
UPDATE public.bookings
   SET service_types = jsonb_build_array(service_type)
 WHERE service_types = '[]'::jsonb;

-- ------------------------------------------------------------
-- 3. Public leads: requests that do NOT require registration.
--    Stored separately from `bookings` so the authenticated booking flow,
--    its RLS and the overbooking-safe validation stay untouched. A lead is a
--    contact request the admin follows up on (especially for negotiable price);
--    it does not hold a calendar slot until the admin creates a real booking.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.leads (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name           TEXT NOT NULL,
    phone               TEXT NOT NULL,
    telegram_username   TEXT,
    pet_name            TEXT,
    pet_breed           TEXT,
    pet_age             INTEGER,
    start_date          DATE,
    end_date            DATE,
    service_types       JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_price_on_request BOOLEAN NOT NULL DEFAULT FALSE,
    estimated_price     NUMERIC(10,2),
    notes               TEXT,
    status              TEXT NOT NULL DEFAULT 'new'
                        CHECK (status IN ('new', 'contacted', 'converted', 'closed')),
    telegram_message_id BIGINT,
    created_at          TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_leads_status  ON public.leads(status);
CREATE INDEX IF NOT EXISTS idx_leads_created ON public.leads(created_at DESC);

-- RLS: leads are created and read only through the server (service_role).
-- Anonymous visitors submit via the API (which uses the service key); they
-- never read the table directly, so no public SELECT policy is granted.
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role all leads" ON public.leads;
CREATE POLICY "Service role all leads" ON public.leads FOR ALL
    USING (auth.role() = 'service_role')
    WITH CHECK (auth.role() = 'service_role');

GRANT ALL ON public.leads TO service_role;
