-- Verify migration 023 (read only). Expected: every column is true.
select
  to_regclass('public.blocked_dates') is not null                                       as table_ok,
  (select c.relrowsecurity and c.relforcerowsecurity from pg_class c
     where c.oid = to_regclass('public.blocked_dates'))                                 as rls_forced,
  not has_table_privilege('anon', 'public.blocked_dates', 'select')                     as anon_closed,
  not has_table_privilege('authenticated', 'public.blocked_dates', 'select')            as authenticated_closed,
  has_table_privilege('service_role', 'public.blocked_dates', 'select')                 as service_ok,
  (select prosrc like '%blocked_dates%' from pg_proc
     where proname = 'check_booking_availability')                                      as availability_knows_blocks,
  (select prosrc like '%blocked_dates%' from pg_proc
     where proname = 'get_unavailable_dates')                                           as unavailable_dates_knows_blocks,
  not has_function_privilege('anon', 'public.get_unavailable_dates(date,date)', 'execute') as rpc_still_closed;
