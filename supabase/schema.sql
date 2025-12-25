-- ============================================
-- TbiliDog Database Schema
-- Supabase PostgreSQL
-- ============================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================
-- PROFILES TABLE (supports both auth and guest users)
-- ============================================
CREATE TABLE IF NOT EXISTS profiles (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name VARCHAR(255) NOT NULL,
    phone VARCHAR(20) NOT NULL UNIQUE,
    language_pref VARCHAR(2) DEFAULT 'ru' CHECK (language_pref IN ('en', 'ru', 'ka')),
    telegram_username VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Index for phone lookups
CREATE INDEX IF NOT EXISTS idx_profiles_phone ON profiles(phone);
CREATE INDEX IF NOT EXISTS idx_profiles_auth_user ON profiles(auth_user_id);

-- ============================================
-- PETS TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS pets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    owner_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    breed VARCHAR(255),
    age INTEGER CHECK (age >= 0 AND age <= 30),
    photo_url TEXT,
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pets_owner ON pets(owner_id);

-- ============================================
-- STORAGE BUCKET FOR PET PHOTOS
-- Run this in Supabase Dashboard -> Storage
-- ============================================
-- INSERT INTO storage.buckets (id, name, public) VALUES ('pet-photos', 'pet-photos', true);
--
-- CREATE POLICY "Users can upload pet photos"
--   ON storage.objects FOR INSERT
--   WITH CHECK (bucket_id = 'pet-photos' AND auth.role() = 'authenticated');
--
-- CREATE POLICY "Anyone can view pet photos"
--   ON storage.objects FOR SELECT
--   USING (bucket_id = 'pet-photos');
--
-- CREATE POLICY "Users can delete own pet photos"
--   ON storage.objects FOR DELETE
--   USING (bucket_id = 'pet-photos' AND auth.uid()::text = (storage.foldername(name))[1]);

-- ============================================
-- BOOKINGS TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS bookings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    pet_id UUID NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    service_type VARCHAR(50) NOT NULL CHECK (service_type IN ('hotel', 'daycare', 'grooming')),
    payment_method VARCHAR(50) NOT NULL CHECK (payment_method IN ('cash', 'online')),
    total_price DECIMAL(10, 2) NOT NULL CHECK (total_price >= 0),
    notes TEXT,
    status VARCHAR(50) DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected', 'cancelled', 'completed')),
    telegram_message_id BIGINT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),

    -- Ensure end_date >= start_date
    CONSTRAINT valid_date_range CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_dates ON bookings(start_date, end_date);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);

-- ============================================
-- AVAILABILITY CHECK FUNCTION
-- Max 3 dogs total per date
-- Max 2 dogs from one owner
-- ============================================
CREATE OR REPLACE FUNCTION check_booking_availability(
    p_start_date DATE,
    p_end_date DATE,
    p_user_id UUID,
    p_exclude_booking_id UUID DEFAULT NULL
)
RETURNS TABLE (
    can_book BOOLEAN,
    reason TEXT,
    available_spots INTEGER,
    user_bookings_count INTEGER
) AS $$
DECLARE
    v_max_capacity INTEGER := 3;
    v_max_per_owner INTEGER := 2;
    v_current_date DATE;
    v_daily_count INTEGER;
    v_user_daily_count INTEGER;
    v_min_available INTEGER := v_max_capacity;
    v_max_user_bookings INTEGER := 0;
BEGIN
    -- Check each date in the range
    v_current_date := p_start_date;

    WHILE v_current_date <= p_end_date LOOP
        -- Count total bookings for this date (only confirmed and pending)
        SELECT COUNT(DISTINCT b.pet_id)
        INTO v_daily_count
        FROM bookings b
        WHERE b.status IN ('confirmed', 'pending')
          AND b.start_date <= v_current_date
          AND b.end_date >= v_current_date
          AND (p_exclude_booking_id IS NULL OR b.id != p_exclude_booking_id);

        -- Count user's bookings for this date (only if user_id provided)
        IF p_user_id IS NOT NULL THEN
            SELECT COUNT(DISTINCT b.pet_id)
            INTO v_user_daily_count
            FROM bookings b
            WHERE b.user_id = p_user_id
              AND b.status IN ('confirmed', 'pending')
              AND b.start_date <= v_current_date
              AND b.end_date >= v_current_date
              AND (p_exclude_booking_id IS NULL OR b.id != p_exclude_booking_id);
        ELSE
            v_user_daily_count := 0;
        END IF;

        -- Track minimum available spots
        IF (v_max_capacity - v_daily_count) < v_min_available THEN
            v_min_available := v_max_capacity - v_daily_count;
        END IF;

        -- Track maximum user bookings
        IF v_user_daily_count > v_max_user_bookings THEN
            v_max_user_bookings := v_user_daily_count;
        END IF;

        -- Check if fully booked
        IF v_daily_count >= v_max_capacity THEN
            RETURN QUERY SELECT
                FALSE,
                'На дату ' || v_current_date::TEXT || ' все места заняты'::TEXT,
                0,
                v_max_user_bookings;
            RETURN;
        END IF;

        -- Check if user already has max pets (only if user_id provided)
        IF p_user_id IS NOT NULL AND v_user_daily_count >= v_max_per_owner THEN
            RETURN QUERY SELECT
                FALSE,
                'Вы уже забронировали максимум (' || v_max_per_owner || ') питомцев на ' || v_current_date::TEXT,
                v_min_available,
                v_max_user_bookings;
            RETURN;
        END IF;

        v_current_date := v_current_date + INTERVAL '1 day';
    END LOOP;

    -- All dates are available
    RETURN QUERY SELECT
        TRUE,
        'Бронирование доступно'::TEXT,
        v_min_available,
        v_max_user_bookings;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================
-- GET UNAVAILABLE DATES FOR CALENDAR
-- Returns dates that are fully booked (3+ dogs)
-- ============================================
CREATE OR REPLACE FUNCTION get_unavailable_dates(
    p_from_date DATE,
    p_to_date DATE
)
RETURNS TABLE (unavailable_date DATE, booked_count INTEGER) AS $$
BEGIN
    RETURN QUERY
    WITH date_series AS (
        SELECT generate_series(p_from_date, p_to_date, '1 day'::INTERVAL)::DATE AS check_date
    ),
    booking_counts AS (
        SELECT
            ds.check_date,
            COUNT(DISTINCT b.pet_id) AS cnt
        FROM date_series ds
        LEFT JOIN bookings b ON
            b.status IN ('confirmed', 'pending')
            AND b.start_date <= ds.check_date
            AND b.end_date >= ds.check_date
        GROUP BY ds.check_date
    )
    SELECT check_date, cnt::INTEGER
    FROM booking_counts
    WHERE cnt >= 3;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================
-- HELPER FUNCTION: Get profile by auth user id
-- ============================================
CREATE OR REPLACE FUNCTION get_profile_id_by_auth()
RETURNS UUID AS $$
BEGIN
    RETURN (SELECT id FROM profiles WHERE auth_user_id = auth.uid());
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================
-- ROW LEVEL SECURITY (RLS)
-- ============================================

-- Enable RLS
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE pets ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;

-- Profiles: Users can only see/edit their own profile (by auth_user_id)
CREATE POLICY "Users can view own profile"
    ON profiles FOR SELECT
    USING (auth_user_id = auth.uid());

CREATE POLICY "Users can update own profile"
    ON profiles FOR UPDATE
    USING (auth_user_id = auth.uid());

CREATE POLICY "Users can insert own profile"
    ON profiles FOR INSERT
    WITH CHECK (auth_user_id = auth.uid());

-- Pets: Users can only see/edit their own pets
CREATE POLICY "Users can view own pets"
    ON pets FOR SELECT
    USING (owner_id IN (SELECT id FROM profiles WHERE auth_user_id = auth.uid()));

CREATE POLICY "Users can insert own pets"
    ON pets FOR INSERT
    WITH CHECK (owner_id IN (SELECT id FROM profiles WHERE auth_user_id = auth.uid()));

CREATE POLICY "Users can update own pets"
    ON pets FOR UPDATE
    USING (owner_id IN (SELECT id FROM profiles WHERE auth_user_id = auth.uid()));

CREATE POLICY "Users can delete own pets"
    ON pets FOR DELETE
    USING (owner_id IN (SELECT id FROM profiles WHERE auth_user_id = auth.uid()));

-- Bookings: Users can see/manage their own bookings
CREATE POLICY "Users can view own bookings"
    ON bookings FOR SELECT
    USING (user_id IN (SELECT id FROM profiles WHERE auth_user_id = auth.uid()));

CREATE POLICY "Users can insert own bookings"
    ON bookings FOR INSERT
    WITH CHECK (user_id IN (SELECT id FROM profiles WHERE auth_user_id = auth.uid()));

CREATE POLICY "Users can update own bookings"
    ON bookings FOR UPDATE
    USING (user_id IN (SELECT id FROM profiles WHERE auth_user_id = auth.uid()));

-- ============================================
-- TRIGGERS FOR updated_at
-- ============================================
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER profiles_updated_at
    BEFORE UPDATE ON profiles
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER pets_updated_at
    BEFORE UPDATE ON pets
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER bookings_updated_at
    BEFORE UPDATE ON bookings
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at();

-- ============================================
-- TRIGGER: Validate booking before insert/update
-- ============================================
CREATE OR REPLACE FUNCTION validate_booking()
RETURNS TRIGGER AS $$
DECLARE
    v_result RECORD;
BEGIN
    -- Check availability
    SELECT * INTO v_result
    FROM check_booking_availability(
        NEW.start_date,
        NEW.end_date,
        NEW.user_id,
        CASE WHEN TG_OP = 'UPDATE' THEN OLD.id ELSE NULL END
    );

    IF NOT v_result.can_book THEN
        RAISE EXCEPTION 'Booking not available: %', v_result.reason;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER validate_booking_trigger
    BEFORE INSERT OR UPDATE ON bookings
    FOR EACH ROW
    EXECUTE FUNCTION validate_booking();

-- ============================================
-- MIGRATION SCRIPT (run once if updating existing DB)
-- ============================================
-- ALTER TABLE profiles ADD COLUMN IF NOT EXISTS auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE;
-- UPDATE profiles SET auth_user_id = id WHERE auth_user_id IS NULL;
-- ALTER TABLE profiles ALTER COLUMN id SET DEFAULT uuid_generate_v4();
-- ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_id_fkey;
