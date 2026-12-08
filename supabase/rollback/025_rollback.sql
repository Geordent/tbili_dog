-- Rollback for migration 025: remove the form rate-limit table and RPC.
-- The app keeps working (it treats a missing RPC as "no limit"); only the
-- database-side limit disappears. Run in SQL Editor inside begin; ... commit;
DROP FUNCTION IF EXISTS public.register_form_submission(TEXT, TEXT, TEXT, INTEGER, INTEGER);
DROP TABLE IF EXISTS public.form_submissions;
