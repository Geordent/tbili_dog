-- Read-only checks. Run BEFORE 018 (to see the problem) and AFTER (to confirm the fix).

-- 1) Who can run the settings function? After 018: only service_role (and owner postgres).
select grantee, privilege_type
from information_schema.routine_privileges
where routine_schema = 'public'
  and routine_name in ('update_business_settings', 'expire_stale_pending_bookings')
order by routine_name, grantee;

-- 2) Write privileges of browser roles. After 018: no INSERT/UPDATE/DELETE rows for anon/authenticated.
select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('profiles', 'bookings')
  and grantee in ('anon', 'authenticated', 'PUBLIC')
order by table_name, grantee, privilege_type;

-- 3) Column-level UPDATE on profiles.role (should be empty after 018).
select grantee, column_name, privilege_type
from information_schema.column_privileges
where table_schema = 'public' and table_name = 'profiles'
  and column_name = 'role' and grantee in ('anon', 'authenticated', 'PUBLIC')
  and privilege_type in ('INSERT', 'UPDATE');

-- 4) Policies on the two tables (informational).
select tablename, policyname, cmd, qual, with_check
from pg_policies where tablename in ('profiles', 'bookings') order by tablename, policyname;
