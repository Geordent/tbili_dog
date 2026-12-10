-- Verify migration 028 (read only). Expected: every column is true.
select
  exists (select 1 from information_schema.tables
          where table_schema = 'public' and table_name = 'booking_refusals')                       as table_exists,
  (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.booking_refusals'::regclass) as rls_forced,
  not has_table_privilege('anon', 'public.booking_refusals', 'select')                             as closed_for_anon,
  not has_table_privilege('authenticated', 'public.booking_refusals', 'insert')                    as closed_for_users,
  has_table_privilege('service_role', 'public.booking_refusals', 'insert')                         as server_can_write;
