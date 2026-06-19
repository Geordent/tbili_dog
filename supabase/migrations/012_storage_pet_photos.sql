-- ============================================================
-- Migration 012: pet-photos storage bucket
-- ============================================================
-- The bucket used to be a manual "create it in the dashboard" step (commented
-- out in schema.sql), so it is missing on fresh / self-hosted Supabase and pet
-- photo uploads fail with "Bucket not found". Create it (public) + policies.
-- The upload API uses the service role (bypasses these policies), but they
-- enable safe direct client access and public reads too.
-- ============================================================

INSERT INTO storage.buckets (id, name, public)
VALUES ('pet-photos', 'pet-photos', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Public read pet photos" ON storage.objects;
CREATE POLICY "Public read pet photos" ON storage.objects
    FOR SELECT USING (bucket_id = 'pet-photos');

DROP POLICY IF EXISTS "Authenticated upload pet photos" ON storage.objects;
CREATE POLICY "Authenticated upload pet photos" ON storage.objects
    FOR INSERT WITH CHECK (bucket_id = 'pet-photos' AND auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Owner delete pet photos" ON storage.objects;
CREATE POLICY "Owner delete pet photos" ON storage.objects
    FOR DELETE USING (bucket_id = 'pet-photos' AND auth.uid()::text = (storage.foldername(name))[1]);
