-- Verify migration 025 (read only). Expected: every column is true.
select
  to_regclass('public.form_submissions') is not null                                          as table_ok,
  (select c.relrowsecurity and c.relforcerowsecurity from pg_class c
     where c.oid = to_regclass('public.form_submissions'))                                    as rls_forced,
  not has_table_privilege('anon', 'public.form_submissions', 'select')                        as anon_closed,
  not has_table_privilege('authenticated', 'public.form_submissions', 'select')               as authenticated_closed,
  has_table_privilege('service_role', 'public.form_submissions', 'insert')                    as service_ok,
  not has_function_privilege('anon',
    'public.register_form_submission(text,text,text,integer,integer)', 'execute')             as rpc_closed_for_anon,
  has_function_privilege('service_role',
    'public.register_form_submission(text,text,text,integer,integer)', 'execute')             as rpc_open_for_server;
