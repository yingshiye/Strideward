-- Make invite-only real below the UI. Until now an account that had not redeemed an invite was only redirected
-- away from the app and refused AI; it could still read and write its own data through the API. From here:
--   1. every table that holds a user's data has a RESTRICTIVE policy: an account must be activated to touch it
--      (the ordinary "you own this row" policies still apply on top);
--   2. every SECURITY DEFINER function that works on a user's data (they bypass RLS) starts by requiring activation;
--   3. reserve_ai_budget can only be called by the server (service role), with the user's id, so a signed-in user
--      can no longer write to the AI ledger directly to use up the shared daily budget.

-- Whether the signed-in user is activated. Used by the policies below and by the functions in step 2.
create or replace function public.is_activated() returns boolean
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select exists (select 1 from public.account_activation where user_id = auth.uid());
$$;

create or replace function public.require_activated() returns void
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if not public.is_activated() then
    raise exception 'account not activated' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.is_activated(), public.require_activated() from public, anon;
grant execute on function public.is_activated(), public.require_activated() to authenticated, service_role;

-- 1. Restrictive policies. `(select ...)` makes Postgres evaluate the check once per statement, not per row.
-- prep_shares, application data etc. keep their public reads through definer functions (get_public_*), which are not affected.
do $$
declare
  t text;
begin
  foreach t in array array[
    'agent_runs', 'ai_calls', 'application_status_history', 'applications', 'embeddings', 'events',
    'planner_blocks', 'planner_calendar_events', 'planner_changes', 'planner_goal_logs', 'planner_goals',
    'planner_inbox_items', 'planner_integrations', 'planner_preferences', 'planner_projects', 'planner_tasks',
    'prep_shares', 'referral_asks', 'referral_contacts', 'referral_messages', 'referral_style_rules', 'referral_templates',
    'resume_entries', 'resume_entry_bullets', 'resume_headers', 'resume_library_blocks', 'resume_library_bullets',
    'resume_sections', 'resume_versions', 'resumes', 'study_task_progress', 'user_field_options', 'user_watchlist'
  ] loop
    execute format(
      'create policy "activated_only" on public.%I as restrictive for all to authenticated using ((select public.is_activated())) with check ((select public.is_activated()))',
      t
    );
  end loop;
end;
$$;

-- 2. Guard the owner-privileged functions: put `perform public.require_activated();` right after the body's `begin`.
-- Skipped: the invite and budget functions (they have their own rules), the public share readers (anonymous by
-- design) and the status-history trigger (it only fires from writes that RLS already gated).
do $$
declare
  r        record;
  def      text;
  patched  text;
  guarded  integer := 0;
begin
  for r in
    select p.oid, p.proname
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.prosecdef
       and has_function_privilege('authenticated', p.oid, 'execute')
       and p.proname not in (
         'create_invite_code', 'list_my_invites', 'redeem_invite_code', 'revoke_invite_code',
         'reserve_ai_budget', 'get_public_prep_share', 'get_public_progress_share',
         'record_application_status', 'is_activated', 'require_activated'
       )
  loop
    def := pg_get_functiondef(r.oid);
    if position('require_activated()' in def) > 0 then
      continue;
    end if;
    patched := regexp_replace(def, E'\nbegin\n', E'\nbegin\n  perform public.require_activated();\n');
    if patched = def then
      raise exception 'could not guard function %', r.oid::regprocedure;
    end if;
    execute patched;
    guarded := guarded + 1;
  end loop;
  if guarded = 0 then
    raise exception 'no functions were guarded';
  end if;
end;
$$;

-- 3. AI budget reservations are made by the server for a user it has already authenticated, never by the user.
drop function public.reserve_ai_budget(text);

create or replace function public.reserve_ai_budget(p_user_id uuid, p_feature text) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  uid        uuid := p_user_id;
  pol        public.ai_budget_policy%rowtype;
  cfg        public.ai_budget_settings%rowtype;
  created    timestamptz;
  divisor    integer := 1;
  global_sum bigint;
  min_count  bigint;
  day_count  bigint;
  user_sum   bigint;
begin
  if uid is null then
    raise exception 'user required' using errcode = '22023';
  end if;

  select * into pol from public.ai_budget_policy where feature = p_feature;
  select * into cfg from public.ai_budget_settings where id;
  if pol.feature is null or cfg.id is null then
    raise exception 'unknown ai feature' using errcode = '22023';
  end if;

  if not exists (select 1 from public.account_activation where user_id = uid) then
    return jsonb_build_object('allowed', false, 'reason', 'inactive', 'retry_after_sec', 0);
  end if;

  -- One lock for every reservation: the global check and the insert below must not interleave across users.
  perform pg_advisory_xact_lock(hashtextextended('ai_budget', 0));

  select u.created_at into created from auth.users u where u.id = uid;
  if created is not null and created > now() - make_interval(days => cfg.new_user_days) then
    divisor := 2;
  end if;

  select coalesce(sum(cost), 0) into global_sum from public.ai_usage where created_at > now() - interval '24 hours';
  if global_sum + pol.cost > cfg.global_daily_budget then
    return jsonb_build_object('allowed', false, 'reason', 'global', 'retry_after_sec', 3600);
  end if;

  select count(*) filter (where created_at > now() - interval '1 minute'), count(*)
    into min_count, day_count
    from public.ai_usage
   where user_id = uid and feature = p_feature and created_at > now() - interval '24 hours';
  if min_count >= pol.per_minute then
    return jsonb_build_object('allowed', false, 'reason', 'rate_minute', 'retry_after_sec', 60);
  end if;
  if day_count >= greatest(1, pol.per_day / divisor) then
    return jsonb_build_object('allowed', false, 'reason', 'rate_day', 'retry_after_sec', 3600);
  end if;

  select coalesce(sum(cost), 0) into user_sum from public.ai_usage where user_id = uid and created_at > now() - interval '24 hours';
  if user_sum + pol.cost > greatest(1, cfg.user_daily_budget / divisor) then
    return jsonb_build_object('allowed', false, 'reason', 'budget', 'retry_after_sec', 3600);
  end if;

  insert into public.ai_usage (user_id, feature, cost) values (uid, p_feature, pol.cost);
  delete from public.ai_usage where user_id = uid and created_at < now() - interval '30 days';
  return jsonb_build_object('allowed', true);
end;
$$;

revoke all on function public.reserve_ai_budget(uuid, text) from public, anon, authenticated;
grant execute on function public.reserve_ai_budget(uuid, text) to service_role;
