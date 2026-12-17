-- Closes the invite-tree risk: until now every account that redeemed a code started with 5 codes of its own, so one
-- invite could fan out into many accounts, each with its own AI allowance. New accounts (redeemed or open sign-up)
-- now start with 0 codes. Accounts that already exist keep the quota they have (the backfilled ones have 5).
-- Hand out invites deliberately with the service role, e.g.
--   update public.account_activation set invite_quota = 3 where user_id = '...';
alter table public.account_activation alter column invite_quota set default 0;
