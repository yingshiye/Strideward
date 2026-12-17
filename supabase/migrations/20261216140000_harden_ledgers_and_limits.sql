-- Follow-ups from the security review.
--
-- 1. ai_calls and agent_runs feed the agent's own limits (token budget, one run at a time), so users must not be
--    able to delete or rewrite them. The server writes them with the service role; users can only read their own rows.
drop policy if exists "ai_calls_insert" on public.ai_calls;
drop policy if exists "ai_calls_delete" on public.ai_calls;
revoke insert, update, delete on table public.ai_calls from authenticated;

drop policy if exists "agent_runs_insert" on public.agent_runs;
drop policy if exists "agent_runs_update" on public.agent_runs;
drop policy if exists "agent_runs_delete" on public.agent_runs;
revoke insert, update, delete on table public.agent_runs from authenticated;

-- 2. A not-activated account may not read the AI ledger, and may not revoke codes.
create policy "activated_only" on public.ai_usage as restrictive for all to authenticated
  using ((select public.is_activated()));

do $$
declare def text;
begin
  select pg_get_functiondef(p.oid) into def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'revoke_invite_code';
  if def is null or position(E'\nbegin\n' in def) = 0 then raise exception 'revoke_invite_code not found or has no begin block'; end if;
  execute replace(def, E'\nbegin\n', E'\nbegin\n  perform public.require_activated();\n');
end $$;

-- 3. A cap on watchlist size per account. The cron job reads every row, so one account must not be able to fill it.
create or replace function public.limit_watchlist_size() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if (select count(*) from public.user_watchlist w where w.user_id = new.user_id) >= 50 then
    raise exception 'watchlist is full (50 pages)' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.limit_watchlist_size() from public, anon, authenticated;
create trigger limit_watchlist_size_before_insert before insert on public.user_watchlist
  for each row execute function public.limit_watchlist_size();
create index if not exists user_watchlist_id_idx on public.user_watchlist (id);
