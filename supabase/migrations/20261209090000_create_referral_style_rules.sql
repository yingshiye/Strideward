-- Writing rules learned from how you edit AI drafts. A rule starts as 'suggested' and does nothing until you turn it
-- on; you can edit or delete any rule. Rules hold short plain-language guidance about HOW you write (length, structure,
-- sign-off), never text from a message, so there is no other person's data here.
create table public.referral_style_rules (
  id             uuid        primary key default gen_random_uuid(),
  user_id        uuid        not null references auth.users(id) on delete cascade,
  text           text        not null check (char_length(btrim(text)) between 3 and 200),
  -- null = applies to every kind of message.
  kind           text        check (kind is null or kind in ('connection_note','ask','follow_up','thank_you')),
  status         text        not null default 'suggested' check (status in ('suggested','on','off')),
  -- How many of your edits showed this habit when it was suggested; 0 for a rule you wrote yourself.
  evidence_count integer     not null default 0 check (evidence_count >= 0),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index referral_style_rules_user_idx on public.referral_style_rules (user_id, created_at desc);
-- The same rule can't be added twice.
create unique index referral_style_rules_unique_idx on public.referral_style_rules (user_id, lower(btrim(text)));

create trigger referral_style_rules_updated_at before update on public.referral_style_rules
  for each row execute function extensions.moddatetime(updated_at);

alter table public.referral_style_rules enable row level security;

create policy "referral_style_rules_select" on public.referral_style_rules for select using (auth.uid() = user_id);
create policy "referral_style_rules_insert" on public.referral_style_rules for insert with check (auth.uid() = user_id);
create policy "referral_style_rules_update" on public.referral_style_rules for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "referral_style_rules_delete" on public.referral_style_rules for delete using (auth.uid() = user_id);

grant select, insert, update, delete on table public.referral_style_rules to authenticated, service_role;
