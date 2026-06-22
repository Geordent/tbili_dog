-- ============================================================
-- Migration 016: transactional business-settings update
-- ============================================================
-- The admin settings PUT used to issue N separate `services` UPDATEs plus a
-- separate `app_settings` UPDATE over the REST API — not atomic, so a partial
-- failure (network drop mid-loop) could leave prices/capacity inconsistent
-- (e.g. some service prices updated but max_capacity not). This function
-- applies every update in a single transaction: a plpgsql function body runs
-- atomically, so any error rolls back the whole change.
-- ============================================================

CREATE OR REPLACE FUNCTION update_business_settings(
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
            price_on_request = (svc->>'price_on_request')::BOOLEAN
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
$$ LANGUAGE plpgsql SECURITY DEFINER;
