-- Verify migration 026 (read only). Expected: every column is true.
select
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'bookings' and column_name = 'visit_slots')   as visit_slots_column,
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'bookings' and column_name = 'hours_per_day') as hours_column,
  public.booking_takes_place('hotel', '[]'::jsonb)                                                      as boarding_takes_place,
  not public.booking_takes_place('daycare', '["daycare"]'::jsonb)                                       as visit_takes_no_place,
  not public.booking_takes_place('grooming', '["grooming"]'::jsonb)                                     as grooming_takes_no_place,
  public.booking_takes_place('grooming', '["grooming","hotel"]'::jsonb)                                 as combo_takes_place,
  (select prosrc like '%booking_takes_place%' from pg_proc where proname = 'check_booking_availability') as availability_boarding_only,
  (select prosrc like '%booking_takes_place%' from pg_proc where proname = 'get_unavailable_dates')      as calendar_boarding_only,
  (select prosrc like '%v_new_place%' from pg_proc where proname = 'validate_booking')                  as trigger_updated,
  not has_function_privilege('anon', 'public.booking_takes_place(text,jsonb)', 'execute')               as helper_closed_for_anon,
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'services' and column_name = 'min_visit_minutes') as min_visit_column,
  (select prosrc like '%min_visit_minutes%' from pg_proc where proname = 'update_business_settings')     as settings_rpc_updated;
