-- Rollback for migration 028: drops the refusal statistics (their data is lost).
-- Run in SQL Editor inside begin; ... commit;
DROP TABLE IF EXISTS public.booking_refusals;
