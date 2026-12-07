-- ============================================================
-- Migration 020: seasonal price periods + "price from" display
-- ============================================================
-- 1. price_periods: admin-managed date ranges with a percent adjustment
--    (negative = discount, positive = markup), for all services or one.
--    Applied per day when a NEW quote/booking is calculated
--    (src/lib/pricing-calc.ts). Stored bookings are never re-priced, so
--    adding, changing or deleting a period never affects existing bookings
--    and can never fail because of them. Overlaps within the same scope are
--    refused by the admin API with a readable message.
-- 2. services.price_from: show the price as "from X / day" on the site.
--    The quote itself is unchanged.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.price_periods (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    label          TEXT NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 60),
    start_date     DATE NOT NULL,
    end_date       DATE NOT NULL,
    adjust_percent INTEGER NOT NULL CHECK (adjust_percent BETWEEN -90 AND 300 AND adjust_percent <> 0),
    service_id     TEXT NULL REFERENCES public.services(id) ON DELETE CASCADE,
    active         BOOLEAN NOT NULL DEFAULT TRUE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT price_periods_range CHECK (end_date >= start_date AND end_date - start_date <= 366)
);

CREATE INDEX IF NOT EXISTS idx_price_periods_dates ON public.price_periods (end_date, start_date) WHERE active;

-- Prices are public information (shown on the landing page); writes go
-- through the admin API (service_role) only.
ALTER TABLE public.price_periods ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read active price periods" ON public.price_periods;
CREATE POLICY "Public read active price periods" ON public.price_periods
    FOR SELECT USING (active);
DROP POLICY IF EXISTS "Service role all price periods" ON public.price_periods;
CREATE POLICY "Service role all price periods" ON public.price_periods FOR ALL
    USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

REVOKE ALL ON public.price_periods FROM anon, authenticated;
GRANT SELECT ON public.price_periods TO anon, authenticated;
GRANT ALL ON public.price_periods TO service_role;

-- 2. "price from" flag ------------------------------------------------------
ALTER TABLE public.services
    ADD COLUMN IF NOT EXISTS price_from BOOLEAN NOT NULL DEFAULT FALSE;

-- Settings RPC learns price_from. COALESCE keeps the current value when an
-- older client omits the key. Same signature, so grants from 018/019 stay.
CREATE OR REPLACE FUNCTION public.update_business_settings(
    p_services JSONB,
    p_settings JSONB
)
RETURNS VOID AS $$
DECLARE
    svc JSONB;
BEGIN
    FOR svc IN SELECT jsonb_array_elements(p_services)
    LOOP
        UPDATE public.services SET
            price_per_day    = (svc->>'price_per_day')::NUMERIC,
            min_days         = (svc->>'min_days')::INTEGER,
            active           = (svc->>'active')::BOOLEAN,
            price_on_request = (svc->>'price_on_request')::BOOLEAN,
            price_from       = COALESCE((svc->>'price_from')::BOOLEAN, price_from)
        WHERE id = svc->>'id';
    END LOOP;

    UPDATE public.app_settings SET
        week_discount       = (p_settings->>'week_discount')::INTEGER,
        second_pet_discount = (p_settings->>'second_pet_discount')::INTEGER,
        max_capacity        = (p_settings->>'max_capacity')::INTEGER,
        max_per_owner       = (p_settings->>'max_per_owner')::INTEGER,
        contact_phone       = p_settings->>'contact_phone',
        contact_instagram   = p_settings->>'contact_instagram',
        contact_telegram    = p_settings->>'contact_telegram',
        pricing_mode        = p_settings->>'pricing_mode',
        announcement        = p_settings->>'announcement'
    WHERE id = 1;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp;
