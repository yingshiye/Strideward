-- Invites become a switch. access_settings.invite_required (default false) decides whether a NEW account is
-- activated on sign-up (false: open sign-up, everyone starts activated) or must redeem a code first (true).
-- The gate itself is unchanged: an account is usable when it has an account_activation row. Because open sign-ups
-- get a row at creation, turning the switch on later locks out only accounts created afterwards.
-- Flip it with the service role:  update access_settings set invite_required = true;
create table public.access_settings (
  id              boolean primary key default true check (id),
  invite_required boolean not null default false
);
insert into public.access_settings (id, invite_required) values (true, false);
alter table public.access_settings enable row level security;
revoke all on table public.access_settings from anon, authenticated;
grant all on table public.access_settings to service_role;

create or replace function public.activate_new_user() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if not coalesce((select s.invite_required from public.access_settings s where s.id), false) then
    insert into public.account_activation (user_id) values (new.id) on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.activate_new_user() from public, anon, authenticated;

create trigger activate_new_user_on_signup
  after insert on auth.users
  for each row execute function public.activate_new_user();
