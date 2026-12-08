-- Verify migration 024 (read only). Expected: every column is true.
select
  (select prosrc not like '%''pending''%' from pg_proc
     where proname = 'check_booking_availability')                    as availability_confirmed_only,
  (select prosrc not like '%''pending''%' from pg_proc
     where proname = 'get_unavailable_dates')                         as calendar_confirmed_only,
  (select prosrc like '%blocked_dates%' from pg_proc
     where proname = 'get_unavailable_dates')                         as closed_days_kept,
  (select prosrc like '%OLD.status <> ''confirmed''%' from pg_proc
     where proname = 'validate_booking')                              as confirm_rechecks,
  (select prosrc not like '%48 hours%' from pg_proc
     where proname = 'expire_stale_pending_bookings')                 as no_48h_rule,
  not has_function_privilege('anon', 'public.get_unavailable_dates(date,date)', 'execute')        as rpc_still_closed,
  not has_function_privilege('anon', 'public.expire_stale_pending_bookings()', 'execute')        as expire_still_closed;
