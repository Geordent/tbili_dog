-- Rollback for migration 018: restores the previous (permissive) privileges.
-- Only use if the app breaks after 018; it re-opens the audit findings.
GRANT EXECUTE ON FUNCTION public.update_business_settings(JSONB, JSONB) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_stale_pending_bookings() TO PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.bookings TO authenticated;
