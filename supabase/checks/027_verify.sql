-- Verify migration 027 (read only). Expected: every column is true.
select
  exists (select 1 from pg_proc where proname = 'home_visit_conflict')                                 as conflict_fn,
  not exists (select 1 from pg_proc where proname in ('hhmm_to_min', 'min_to_hhmm'))                  as no_draft_helpers,
  public.home_visit_conflict(current_date, current_date, null, null) is null                             as no_slots_no_check,
  (select prosrc like '%home_visit_conflict%' from pg_proc where proname = 'validate_booking')         as trigger_updated,
  (select prosrc like '%visit_slots IS NOT DISTINCT FROM%' from pg_proc where proname = 'validate_booking') as slots_change_rechecked,
  not has_function_privilege('anon', 'public.home_visit_conflict(date,date,jsonb,uuid)', 'execute')    as closed_for_anon,
  not has_function_privilege('authenticated', 'public.home_visit_conflict(date,date,jsonb,uuid)', 'execute') as closed_for_users;
