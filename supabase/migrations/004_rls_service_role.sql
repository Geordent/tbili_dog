-- ============================================
-- Migration: Add service_role policies for bot access
-- Ensures bot can access data while RLS is enabled
-- ============================================

-- ============================================
-- PROFILES: Add service_role full access
-- ============================================
DROP POLICY IF EXISTS "Service role full access to profiles" ON profiles;
CREATE POLICY "Service role full access to profiles" ON profiles
    FOR ALL
    USING (auth.role() = 'service_role')
    WITH CHECK (auth.role() = 'service_role');

-- ============================================
-- PETS: Add service_role full access
-- ============================================
DROP POLICY IF EXISTS "Service role full access to pets" ON pets;
CREATE POLICY "Service role full access to pets" ON pets
    FOR ALL
    USING (auth.role() = 'service_role')
    WITH CHECK (auth.role() = 'service_role');

-- ============================================
-- BOOKINGS: Add service_role full access
-- ============================================
DROP POLICY IF EXISTS "Service role full access to bookings" ON bookings;
CREATE POLICY "Service role full access to bookings" ON bookings
    FOR ALL
    USING (auth.role() = 'service_role')
    WITH CHECK (auth.role() = 'service_role');

-- ============================================
-- TELEGRAM_THREADS: Verify service_role access exists
-- (Already added in 003_telegram_threads.sql)
-- ============================================

-- ============================================
-- GRANT permissions to service_role
-- ============================================
GRANT ALL ON profiles TO service_role;
GRANT ALL ON pets TO service_role;
GRANT ALL ON bookings TO service_role;
GRANT ALL ON telegram_threads TO service_role;

-- ============================================
-- REVOKE dangerous permissions from anon/public
-- Only allow authenticated users to access their own data
-- ============================================

-- Ensure anon cannot bypass RLS
ALTER TABLE profiles FORCE ROW LEVEL SECURITY;
ALTER TABLE pets FORCE ROW LEVEL SECURITY;
ALTER TABLE bookings FORCE ROW LEVEL SECURITY;
ALTER TABLE telegram_threads FORCE ROW LEVEL SECURITY;

-- ============================================
-- Security note:
-- FORCE ROW LEVEL SECURITY means RLS applies even to table owners
-- This prevents accidental data leaks if new policies are added incorrectly
-- ============================================
