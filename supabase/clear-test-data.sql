-- ============================================
-- Clear Test Data Script
-- Run this in Supabase SQL Editor to clear test bookings
-- ============================================

-- View current bookings (run this first to see what exists)
SELECT
    b.id,
    b.start_date,
    b.end_date,
    b.status,
    b.service_type,
    p.full_name,
    pet.name as pet_name,
    b.created_at
FROM bookings b
LEFT JOIN profiles p ON b.user_id = p.id
LEFT JOIN pets pet ON b.pet_id = pet.id
ORDER BY b.start_date;

-- View booking count by date (to see which dates are "full")
SELECT
    d.date_val,
    COUNT(DISTINCT b.pet_id) as booking_count
FROM generate_series(
    CURRENT_DATE,
    CURRENT_DATE + INTERVAL '30 days',
    '1 day'::INTERVAL
) AS d(date_val)
LEFT JOIN bookings b ON
    b.status IN ('confirmed', 'pending')
    AND b.start_date <= d.date_val
    AND b.end_date >= d.date_val
GROUP BY d.date_val
HAVING COUNT(DISTINCT b.pet_id) > 0
ORDER BY d.date_val;

-- ============================================
-- DANGER ZONE: Uncomment to delete test data
-- ============================================

-- Option 1: Cancel all pending bookings (safe)
-- UPDATE bookings SET status = 'cancelled' WHERE status = 'pending';

-- Option 2: Delete all bookings (use with caution!)
-- DELETE FROM bookings;
-- DELETE FROM pets;
-- DELETE FROM profiles WHERE auth_user_id IS NULL; -- Only guest profiles

-- Option 3: Delete everything and start fresh
-- TRUNCATE bookings, pets, profiles CASCADE;
