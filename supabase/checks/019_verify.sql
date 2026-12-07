-- Read-only checks after applying 019.

-- 1) Only service_role (and the owner) may execute business RPCs.
select routine_name, grantee, privilege_type
from information_schema.routine_privileges
where routine_schema = 'public'
  and routine_name in ('check_booking_availability','get_unavailable_dates',
                       'expire_stale_pending_bookings','update_business_settings','validate_booking')
order by routine_name, grantee;

-- 2) Every SECURITY DEFINER function in public has a pinned search_path (expect 0 rows).
select p.proname
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prosecdef
  and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%');

-- 3) profiles.phone is nullable and no empty strings remain (expect is_nullable = YES, empty = 0).
select is_nullable from information_schema.columns
where table_schema = 'public' and table_name = 'profiles' and column_name = 'phone';
select count(*) as empty_phones from public.profiles where btrim(phone) = '';

-- 4) Days that are currently over capacity (informational; 019 lets these be cancelled).
select d::date as day, count(distinct b.pet_id) as dogs, s.max_capacity
from public.app_settings s,
     generate_series(current_date, current_date + 120, interval '1 day') d
join public.bookings b on b.status in ('pending','confirmed') and d::date between b.start_date and b.end_date
group by d, s.max_capacity
having count(distinct b.pet_id) > s.max_capacity
order by 1;
