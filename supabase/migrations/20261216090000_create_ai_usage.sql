-- AI spend ledger and limits. One ai_usage row per reserved model call: who, which feature, and the fixed
-- cost estimate in "budget units" (roughly tokens) the policy table assigns to that feature. Numbers and labels
-- only, never prompt or answer text.
--
-- Why a separate table: the older limits count rows in ai_calls, agent_runs and referral_messages, which a
-- signed-in user can delete through the API, so a user could reset their own limit. Here:
--   * users can read their own ai_usage rows but cannot insert, update or delete them;
--   * the only way to add a row is reserve_ai_budget(p_feature), which takes NO limits or costs from the caller:
--     they live in ai_budget_policy / ai_budget_settings, which only the service role can change;
--   * every reservation takes one shared lock, so two users cannot both slip under the global cap.
create table public.ai_usage (
  id         uuid        primary key default gen_random_uuid(),
  user_id    uuid        not null references auth.users(id) on delete cascade,
  feature    text        not null check (char_length(feature) between 1 and 60),
  cost       integer     not null check (cost between 1 and 1000000),
  created_at timestamptz not null default now()
);
create index ai_usage_user_created_idx on public.ai_usage (user_id, created_at desc);
create index ai_usage_created_idx on public.ai_usage (created_at desc);

alter table public.ai_usage enable row level security;
create policy "ai_usage_select" on public.ai_usage for select using (auth.uid() = user_id);

revoke all on table public.ai_usage from anon, authenticated;
grant select on table public.ai_usage to authenticated;
grant all on table public.ai_usage to service_role;

-- What one call of each feature costs and how often one user may make it. Change with the service role, e.g.
--   update public.ai_budget_policy set per_day = 20 where feature = 'extract_job';
-- A feature that is not listed here cannot be reserved, so it cannot call a model. src/lib/ai/server/budget.ts lists the same names.
create table public.ai_budget_policy (
  feature    text    primary key check (char_length(feature) between 1 and 60),
  cost       integer not null check (cost between 1 and 1000000),
  per_minute integer not null check (per_minute >= 1),
  per_day    integer not null check (per_day >= 1)
);
-- referral_agent: a run is cut off at 40,000 tokens, so it is charged 50,000.
insert into public.ai_budget_policy (feature, cost, per_minute, per_day) values
  ('referral_agent', 50000, 2, 10),
  ('referral_draft',  8000, 5, 40),
  ('referral_rules',  6000, 2, 10),
  ('extract_job',     8000, 3, 30),
  ('referral_profile', 3000, 3, 20);

-- One row. user_daily_budget: all of one user's features together per 24 h. global_daily_budget: every user's
-- spend per 24 h (about USD 2 a day at roughly 3 USD per million units, a deliberately pessimistic rate; raise it with the
-- service role when you want more); when it is reached all AI pauses and the rest of the app keeps working. Accounts younger than
-- new_user_days get half the per-day limits and half the user budget.
create table public.ai_budget_settings (
  id                  boolean primary key default true check (id),
  user_daily_budget   integer not null check (user_daily_budget >= 1),
  global_daily_budget bigint  not null check (global_daily_budget >= 1),
  new_user_days       integer not null check (new_user_days >= 0)
);
insert into public.ai_budget_settings (id, user_daily_budget, global_daily_budget, new_user_days) values (true, 150000, 700000, 7);

alter table public.ai_budget_policy enable row level security;
alter table public.ai_budget_settings enable row level security;
revoke all on table public.ai_budget_policy, public.ai_budget_settings from anon, authenticated;
grant all on table public.ai_budget_policy, public.ai_budget_settings to service_role;

-- Checks the limits and, if there is room, records the call. Returns {allowed, reason, retry_after_sec}.
--   reason: 'global' (everyone's spend for the day is at the cap), 'rate_minute' and 'rate_day' (this feature),
--           'budget' (this user's total for the day).
create or replace function public.reserve_ai_budget(p_feature text) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  uid        uuid := auth.uid();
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
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select * into pol from public.ai_budget_policy where feature = p_feature;
  select * into cfg from public.ai_budget_settings where id;
  if pol.feature is null or cfg.id is null then
    raise exception 'unknown ai feature' using errcode = '22023';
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

revoke all on function public.reserve_ai_budget(text) from public, anon;
grant execute on function public.reserve_ai_budget(text) to authenticated, service_role;
