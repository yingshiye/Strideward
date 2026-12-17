-- Invite-only access. A new account exists but is not "activated" until it redeems an invite code; the app
-- sends non-activated users to /invite and AI features refuse them (see reserve_ai_budget below). Everyone who
-- already has an account is activated by this migration.
--
-- Users can read their own rows here but never write them: codes are made, revoked and redeemed only through the
-- functions below, which run as the table owner and take no trust from the caller.

-- One row per activated account. invited_by is null for accounts that existed before invites.
-- invite_quota is how many live (not revoked) codes this account may hold; raise it with the service role,
-- e.g. update public.account_activation set invite_quota = 1000 where user_id = '...';
create table public.account_activation (
  user_id      uuid        primary key references auth.users(id) on delete cascade,
  activated_at timestamptz not null default now(),
  invited_by   uuid        references auth.users(id) on delete set null,
  invite_quota integer     not null default 5 check (invite_quota >= 0)
);
alter table public.account_activation enable row level security;
create policy "account_activation_select" on public.account_activation for select using (auth.uid() = user_id);
revoke all on table public.account_activation from anon, authenticated;
grant select on table public.account_activation to authenticated;
grant all on table public.account_activation to service_role;

insert into public.account_activation (user_id) select id from auth.users on conflict do nothing;

-- One-time codes: 8 characters from an alphabet without I, L, O, 0 or 1 (31^8 is about 8.5e11 possibilities).
create table public.invite_codes (
  id         uuid        primary key default gen_random_uuid(),
  code       text        not null unique check (code ~ '^[A-HJKMNP-Z2-9]{8}$'),
  created_by uuid        not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  used_by    uuid        references auth.users(id) on delete set null,
  used_at    timestamptz,
  revoked_at timestamptz,
  check (used_at is null or revoked_at is null)
);
create index invite_codes_created_by_idx on public.invite_codes (created_by, created_at desc);
alter table public.invite_codes enable row level security;
create policy "invite_codes_select" on public.invite_codes for select using (auth.uid() = created_by);
revoke all on table public.invite_codes from anon, authenticated;
grant select on table public.invite_codes to authenticated;
grant all on table public.invite_codes to service_role;

-- Failed redeem attempts, to slow down code guessing. No grants for users at all.
create table public.invite_attempts (
  id         uuid        primary key default gen_random_uuid(),
  user_id    uuid        not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index invite_attempts_user_created_idx on public.invite_attempts (user_id, created_at desc);
-- The expiry sweep in redeem_invite_code deletes by time across all users.
create index invite_attempts_created_idx on public.invite_attempts (created_at);
alter table public.invite_attempts enable row level security;
revoke all on table public.invite_attempts from anon, authenticated;
grant all on table public.invite_attempts to service_role;

-- Redeem a code for the signed-in user. Returns {ok, reason?, retry_after_sec?}.
--   reason: 'invalid' (no such code, already used, or revoked: deliberately not told apart),
--           'too_many_attempts' (10 failures in an hour).
-- Failures are returned, not raised, so the attempt row survives.
create or replace function public.redeem_invite_code(p_code text) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  uid  uuid := auth.uid();
  norm text;
  c    public.invite_codes%rowtype;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('invite_user:' || uid::text, 0));

  if exists (select 1 from public.account_activation where user_id = uid) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;

  delete from public.invite_attempts where created_at < now() - interval '1 day';
  if (select count(*) from public.invite_attempts where user_id = uid and created_at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('ok', false, 'reason', 'too_many_attempts', 'retry_after_sec', 3600);
  end if;

  norm := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if norm ~ '^[A-HJKMNP-Z2-9]{8}$' then
    select * into c from public.invite_codes where code = norm for update;
  end if;
  if c.id is null or c.used_at is not null or c.revoked_at is not null then
    insert into public.invite_attempts (user_id) values (uid);
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  update public.invite_codes set used_by = uid, used_at = now() where id = c.id;
  insert into public.account_activation (user_id, invited_by) values (uid, c.created_by);
  return jsonb_build_object('ok', true);
end;
$$;

-- Make a new code for the signed-in, activated user, if they have room. Returns {ok, code?, reason?}.
--   reason: 'not_activated', 'quota' (they already hold invite_quota live codes; revoke one to free a slot).
create or replace function public.create_invite_code() returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  uid      uuid := auth.uid();
  quota    integer;
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  bytes    bytea;
  picks    constant integer[] := array[0, 1, 2, 3, 4, 5, 9, 10];
  candidate text;
  i        integer;
  tries    integer := 0;
  new_id   uuid;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('invite_user:' || uid::text, 0));

  select invite_quota into quota from public.account_activation where user_id = uid;
  if quota is null then
    return jsonb_build_object('ok', false, 'reason', 'not_activated');
  end if;
  if (select count(*) from public.invite_codes where created_by = uid and revoked_at is null) >= quota then
    return jsonb_build_object('ok', false, 'reason', 'quota');
  end if;

  loop
    -- A random (v4) uuid has fixed bits at bytes 6 and 8, so those two are skipped.
    bytes := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    candidate := '';
    foreach i in array picks loop
      candidate := candidate || substr(alphabet, (get_byte(bytes, i) % 31) + 1, 1);
    end loop;
    insert into public.invite_codes (code, created_by) values (candidate, uid) on conflict (code) do nothing returning id into new_id;
    exit when new_id is not null;
    tries := tries + 1;
    if tries >= 5 then
      raise exception 'could not make a code' using errcode = '55000';
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'code', candidate);
end;
$$;

-- Take back an unused code. Returns true if it was yours, unused and not already revoked. A revoked code frees its slot.
create or replace function public.revoke_invite_code(p_id uuid) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  uid uuid := auth.uid();
  n   integer;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  update public.invite_codes set revoked_at = now() where id = p_id and created_by = uid and used_at is null and revoked_at is null;
  get diagnostics n = row_count;
  return n = 1;
end;
$$;

-- Your quota and your live codes, newest first. For a used code, who joined: their name, else the part of their
-- email before the @ (you gave them the code, so you already know who they are).
create or replace function public.list_my_invites() returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  uid uuid := auth.uid();
  quota integer;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  select invite_quota into quota from public.account_activation where user_id = uid;
  return jsonb_build_object(
    'quota', coalesce(quota, 0),
    'codes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'code', c.code,
        'created_at', c.created_at,
        'used_at', c.used_at,
        'used_by_label', case when c.used_at is null then null else coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), nullif(split_part(u.email, '@', 1), ''), 'Someone') end
      ) order by c.created_at desc)
      from public.invite_codes c
      left join auth.users u on u.id = c.used_by
      where c.created_by = uid and c.revoked_at is null
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.redeem_invite_code(text), public.create_invite_code(), public.revoke_invite_code(uuid), public.list_my_invites() from public, anon;
grant execute on function public.redeem_invite_code(text), public.create_invite_code(), public.revoke_invite_code(uuid), public.list_my_invites() to authenticated, service_role;

-- AI features need an activated account. Same function as before plus the activation check.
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
