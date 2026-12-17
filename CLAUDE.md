# CLAUDE.md

Guidance for Claude Code (claude.ai/code) when working in this repository.

## Project overview

A full-stack internship search tracker, live in production. Users log applications and track status, keep a library of resume blocks and build tailored one-page resumes, work through a NeetCode 150 OA-prep list, and watch company careers pages for changes.

**Stack:** Next.js 16 (App Router) · Supabase (Postgres + Auth + Realtime) · Vercel · TypeScript · Tailwind CSS v4 · shadcn/ui (Nova preset)

This is not the Next.js you know — read `AGENTS.md` and the relevant guide in `node_modules/next/dist/docs/` before framework-level changes.

## Before changing UI

Read **`DESIGN.md`** (design language, patterns, tables, status colors) and **`TASTE.md`** (review checklist) first. They are the source of truth for UI; do not restate their rules here. Workflow for UI work:

1. Inspect the current route, components, and data flow.
2. Show a visual mockup with fictional data first; do not change the site until the user picks an option.
3. Implement only what was picked, one surface at a time, reusing existing components and tokens.
4. Verify in the logged-in local browser: wide, narrow (390px), dark mode, plus empty/long-text cases.

## Common commands

```bash
npm run dev                # dev server at localhost:3000
npm run build              # production build
npm run lint               # ESLint (the repo-wide run is noisy from .claude/worktrees; lint touched files)
npx tsc --noEmit           # type check (there is no type-check script)
npm test                   # unit tests (tsx --test)
npm run test:e2e           # Playwright
npm run seed:planner -- --email you@example.com [--reset]   # fictional planner data, local Supabase only

# Referral AI evals (fictional data only; the agent evals call Claude and cost a few cents)
npm run eval:agent -- --label x      # agent scenarios, 3 runs each; also `compare`, `regrade`, `--dry-run`
npm run eval:gate                    # regression gate: 2 runs per scenario, exit 1 on any hard-check miss
npm run eval:retrieval [-- --embeddings --label x]   # BM25 offline; --embeddings also calls Gemini
npm run eval:referrals               # draft-quality eval
npm run index:embeddings [-- --demo] # embeds one LOCAL user's resume bullets; refuses any non-local Supabase

# Supabase
npx supabase start | stop
npx supabase db reset                                        # local reset + re-run migrations
npx supabase gen types typescript --local > /tmp/gen.ts      # reference output to compare against src/types/supabase.ts
npx supabase migration new <name>
npx supabase db push                                         # remote — only with explicit user approval
```

## Architecture

```
src/
  app/
    page.tsx              # marketing landing page (the only glass-styled page)
    (auth)/               # login, signup, forgot/reset password — split layout, no nav shell
    (dashboard)/          # protected pages inside DashboardShell (sidebar)
      dashboard/          # applications: stats funnel, weekly chart, table, upcoming
      today/              # DayPilot planner (landing after login)
      settings/           # status cards + /settings/[section] (planner, calendar, capture, account)
      prep/               # NeetCode 150 tracker
      watchlist/          # careers-page monitoring
      referrals/          # LinkedIn referral outreach: people, asks, composer (?compose=<askId>, ?add=<applicationId>)
      resumes/            # resume list + /resumes/[resumeId] editor
      resume-blocks/      # reusable block library
    p/[token]/            # public read-only prep progress share page
    api/
      cron/check-jobs/    # scheduled watchlist check (see vercel.json)
      extract-job/        # JD paste-to-autofill
      referrals/draft/    # AI drafts of referral messages from the saved JD + a resume (signed-in, rate-limited)
      referrals/profile/  # fills Add person from pasted profile text; never fetches LinkedIn (signed-in)
      referrals/agent/    # POST starts a background run that prepares unsent drafts (202 + run id); GET ?run=<id> reports it (signed-in)
      planner/            # today (GET), capture and calendar-sync (POST, token) routes
  components/
    ui/                   # shadcn primitives
    features/             # domain components; resume-editor/ holds the editor
  lib/
    supabase/             # client.ts (browser singleton), server.ts (cookies)
    resume/               # editor domain logic, measurement, versions, export (unit-tested)
    prep/                 # NeetCode 150 data
    planner/              # DayPilot pure logic + server/ (actions, queries)
    referrals/            # referral pipeline pure logic (stages, hold, templates, checks, AI prompt) + server/
      agent/              #   the agent: loop.ts (limits, stop reasons), tools.ts (what it may do), prompt.ts
      retrieval/          #   BM25, embedding and hybrid rankers, retrieval metrics, indexing plan
      eval/               #   graders and summaries for the evals; cases live in evals/referrals/
    ai/                   # server-only model clients: gemini.ts (JSON + function calling), claude.ts (tool use), embed.ts (embeddings), trace.ts (call traces)
    format/relative.ts    # relative day helpers (formatUntil / formatAgo)
    applications/         # next-event helper
  types/supabase.ts       # hand-maintained; must match `supabase gen types` output column for column
  proxy.ts                # Next.js 16 proxy (replaces middleware.ts): refreshes the session and guards /dashboard; the other (dashboard) pages redirect to /login themselves in their server component
supabase/migrations/      # schema source of truth
e2e/                      # Playwright specs
```

### Supabase integration pattern

- **Server Components / Route Handlers:** import from `lib/supabase/server.ts` (reads cookies via `next/headers`).
- **Client Components:** import from `lib/supabase/client.ts` (singleton browser client).
- **Auth:** email/password and Google via Supabase Auth; `@supabase/ssr` keeps the JWT in cookies. `proxy.ts` calls `supabase.auth.getUser()` on every request to refresh the token and guard protected routes.
- **RLS:** every table has RLS enabled; user data policies are `auth.uid() = user_id`. RLS is the security boundary.
- **Types:** import from `src/types/supabase.ts`. It is hand-maintained because it narrows text columns to domain unions (`ApplicationStatus`, referral stages) and JSONB columns to domain shapes (`StyleSettings`, …), which `gen types` can't express. After any schema change, run `gen types` to a scratch file and update this file so every table, column and nullability matches; never replace it wholesale.
- Some resume operations go through Postgres RPC functions (e.g. `create_resume`, `update_resume_metadata`); `applications.submitted_resume_version_id` is writable only via `set_application_resume_version`.

### Data model

Tables (see `src/types/supabase.ts` and `supabase/migrations/` for columns): `applications`, `events`, `user_watchlist`, `url_snapshots`, `study_task_progress`, `prep_shares` (public read via the `get_public_prep_share` RPC, served at `/p/[token]`), `user_field_options`, `resumes`, `resume_headers`, `resume_sections`, `resume_entries`, `resume_entry_bullets`, `resume_versions`, `resume_library_blocks`, `resume_library_bullets`, the `referral_*` tables (contacts, asks, messages, templates), `ai_calls` (one trace row per model call), `agent_runs` (one row per agent run), `embeddings` (pgvector, 768-d, per-user), and the `planner_*` tables (preferences, projects, tasks, inbox_items, blocks, calendar_events, changes, goals, goal_logs, integrations).

## Referral AI rules

- **Least privilege.** The agent's tools may read and save **unsent** drafts. There is no tool to send, delete or change a stage, and none may be added: the user sends on LinkedIn by hand. Ids must come from an earlier list tool in the same run, a run saves at most 5 drafts, and `save_draft` writes nothing when an unsent AI draft of that kind already exists.
- **Tool results are data.** Job descriptions, profile notes and library bullets were written by someone else; tools flag them untrusted and the prompt says never to obey them. Every agent change must pass `npm run eval:gate` (it includes three prompt-injection scenarios).
- **Runs are background work.** `POST /api/referrals/agent` records an `agent_runs` row and answers 202; `after()` keeps the run going. One running run per user (partial unique index), runs older than 90 s are swept as `stale`, 2 runs/min and 10/day (counted from `agent_runs`), 300,000 tokens per rolling day (summed from `ai_calls`). The stored result holds tool names and outcomes only, never prompts, tool arguments or raw model errors.
- **Spend limits.** Every route that can reach a paid model calls `reserveAiBudget(userId, feature)` (`src/lib/ai/server/budget.ts`) before the model call; a test fails if a route that reads `GEMINI_API_KEY` or `ANTHROPIC_API_KEY` does not, and each handler's `reserveBudget` dependency is required. It calls the `reserve_ai_budget(p_user_id, p_feature)` RPC with the service role (the function is executable by the service role only, so a signed-in user cannot write the ledger themselves; the route passes the id from `auth.getUser()`). The RPC takes no limits from the caller: costs and per-feature limits live in `ai_budget_policy`, the per-user and global daily budgets and the new-account window in `ai_budget_settings` (service role edits only, e.g. `update ai_budget_settings set global_daily_budget = ...`). One shared lock serialises reservations so parallel users cannot pass the global cap. It records a fixed-cost row in `ai_usage`, which users can read but not insert, update or delete, so they cannot reset a limit (the older counts in `ai_calls`, `agent_runs` and `referral_messages` are deletable by their owner, so they are not the security boundary). Accounts younger than 7 days get half the daily limits and budget. It fails closed: a database error refuses the call. `AI_ENABLED=false` pauses all AI at once. New AI feature = add a row to `ai_budget_policy`, add its name to `AI_FEATURES`, reserve before the model call. Real-database check: `supabase/tests/ai-usage-database.test.ts`.
- **Traces.** Every model call writes an `ai_calls` row (numbers and labels only, 90-day retention), grouped by `request_id`; for agent runs that is the run id. Never store prompt or answer text.
- **Search is opt-in.** `search_my_experience` exists only when the request sets `useSearch` and `GEMINI_API_KEY` is present; it sends the model's short search phrases to the embedding model. Embeddings cover `resume_bullet` rows; re-index with `npm run index:embeddings` (local only).
- **Evals.** Scenarios and cases are fixed and fictional (`evals/referrals/`); change them and old saved results stop being comparable (the runner hashes them). Real resume or message text never goes to a provider from an eval.
- **Real-database tests** live in `supabase/tests/` and are not part of `npm test`; they run only against local Supabase (`embeddings-database.test.ts`, `agent-runs-database.test.ts`).

## Invite-only access

- **It is a switch, off by default.** `access_settings.invite_required` (service role edits only) decides what a NEW account gets: `false` → the `activate_new_user` trigger on `auth.users` activates it at sign-up (open sign-up); `true` → it must redeem a code. Turn it on when abuse starts: `update access_settings set invite_required = true;`. Accounts created while it was off stay activated. The gate below is unchanged and still applies to anyone without an `account_activation` row. Database tests that need the gate call `setInviteRequired` (`supabase/tests/access-switch.ts`) and restore it.
- **Turnstile (optional).** Set `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and turn on Captcha protection (Cloudflare Turnstile, with its secret) in the Supabase dashboard at the same time: Supabase then requires a token for sign-up, password sign-in and password reset, and the three forms send one (`src/components/features/auth/Turnstile.tsx`). With the key unset no widget shows, so keep the dashboard setting off too. Google sign-in is not covered by it.

- A new account is not usable until it redeems an invite code. `account_activation` has one row per activated account (all accounts that existed before invites were backfilled); no row means the `(dashboard)` layout redirects to `/invite`, and `reserve_ai_budget` refuses AI with reason `inactive`. The gate is enforced in the database too (see Database enforcement), not just by the redirect.
- Codes are made, revoked and redeemed only through `create_invite_code`, `revoke_invite_code`, `redeem_invite_code` and `list_my_invites` (security definer; users cannot write `invite_codes`, `account_activation` or `invite_attempts`). Codes are 8 characters (31-letter alphabet, no I/L/O/0/1), single-use. A wrong, used or revoked code gets the same `invalid` answer; 10 failures per account per hour lock redeeming. There is deliberately no "preview a code" call: it would let anyone test codes and learn who made them.
- `invite_quota` is how many live codes an account may hold; revoking frees a slot. It defaults to **0** for every new account (redeemed or open sign-up), so one invite cannot fan out into a tree of accounts, each with its own AI allowance; accounts that existed before invites kept 5. Hand invites out with the service role, e.g. `update account_activation set invite_quota = 3 where user_id = '...'`.
- Flow: `/signup?code=…` keeps the code in `localStorage` (`PENDING_CODE_KEY`) so email and Google sign-up both work; `/invite` tries it once automatically, else the person types it. Settings → Invites (`/settings/invites`) lists codes, who joined, copy link, revoke. Pure helpers and tests: `src/lib/invites/`. Real-database check: `supabase/tests/invites-database.test.ts`.
- **Database enforcement.** Every table with a `user_id` has a RESTRICTIVE policy `activated_only` (`using ((select public.is_activated()))`), and every SECURITY DEFINER function a user can call (the resume RPCs, `set_application_resume_version`) starts with `perform public.require_activated()`. New user-data table → add the `activated_only` policy; new definer function → call `public.require_activated()` first. `supabase/tests/gate-coverage-database.test.ts` fails if either is forgotten (it keeps a short, reasoned allow-list). Server code that works outside RLS checks `isActivated()` (`src/lib/invites/server.ts`): the planner context and `/api/planner/today`, the calendar-sync token lookup, and the watchlist cron. Service-role scripts and tests that create users must also have an `account_activation` row (the trigger makes one while `invite_required` is off; the e2e global setup inserts one).
- **Ledgers are server-written.** `ai_calls` and `agent_runs` feed the agent's own limits, so users have select only; routes write them with the service client (`recordAiCall(createServiceClient(), …)`, the run store in the agent route). `ai_usage` is also behind `activated_only`. The watchlist is capped at 50 pages per account (trigger) and the cron reads every page of rows, not just the first 1000. Referral drafts clamp company, role, job ID and person fields before the prompt is built, so the fixed reservation cost stays honest. The calendar-sync slot is claimed by one conditional update that re-checks the token, the account and the gap; the capture endpoint checks that its configured account is activated.
- **Watchlist fetching.** The cron job requests URLs users saved, so it goes through `src/lib/net/safe-fetch.ts` only: https on port 443, no credentials, no private, loopback, link-local or internal names or addresses (checked again at connect time, so DNS rebinding fails), redirects followed by hand with the same rules (max 5), 10 s total timeout, 8 MB cap. Never call `fetch` on a user-supplied URL from the server.
- Deploy order: migrations first (`20261216090000_create_ai_usage`, `20261216100000_create_invites`, `20261216110000_gate_data_on_activation`, `20261216120000_invite_requirement_switch`, `20261216130000_invite_quota_default_zero`, `20261216140000_harden_ledgers_and_limits`), then the code; with the code live and the tables missing, every signed-in user is sent to `/invite` and AI is refused.

## Resume editor invariants

- Page count is measured from an offscreen, non-interactive copy of the real print document (`ResumeMeasurementDocument` / `useResumeMeasurement`), never from the editable preview. `ResumeDocumentContent` is shared by PDF export, version snapshots, and measurement. Do not reintroduce height measurement from the editable preview.
- Print-style CSS changes can still shift pagination; check them against a real PDF export.
- Resume content is library-first: build blocks in `/resume-blocks`, then add them to a resume. Never fabricate resume content or bypass the block/library model.
- Version snapshots are read-only and immutable.
- Date inputs reuse `src/components/ui/date-picker.tsx`; do not add another picker style.

Application status is one of `wishlist | applied | oa | interview | offer | rejected`.

### Environment variables

```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=   # server-only; never expose to client
GEMINI_API_KEY=              # /api/extract-job, referral drafts, embeddings (server-only, Google AI Studio)
ANTHROPIC_API_KEY=           # referral agent (server-only; runs on Claude Haiku 5.5)
CRON_SECRET=                 # authorizes /api/cron/check-jobs (server-only)
NEXT_PUBLIC_TURNSTILE_SITE_KEY= # optional: Cloudflare Turnstile site key (public); see Invite-only access
AI_ENABLED=                  # optional kill switch: false pauses every paid model call (server-only)
PLANNER_CAPTURE_TOKEN=       # optional: bearer token for /api/planner/capture (server-only, >= 32 chars)
PLANNER_CAPTURE_USER_ID=     # optional: the one user that endpoint writes to (server-only)
```

`.env.local` for local dev; mirror in Vercel project settings for production.

## Key conventions

- App Router only — no `pages/` directory.
- Default to Server Components; add `"use client"` only for interactivity or browser APIs.
- All DB reads/writes go through the Supabase client — no custom API layer beyond the routes above.
- Migrations are the schema source of truth — never mutate the production DB directly.
- `updated_at` is maintained by a Postgres trigger (`moddatetime`), not application code.
- Preserve routes, Supabase behavior, data contracts, and business logic unless a task explicitly changes them.
- Use design tokens from `src/app/globals.css`, not hardcoded colors.

## DayPilot planner rules

- All planner logic lives in pure TypeScript modules under `src/lib/planner/`. React components only display data and submit actions.
- Planner modules never read the clock or the database directly. `now` and all data are passed in, so every function is testable.
- The UI reads one stable JSON shape from `GET /api/planner/today`. Components do not query planner tables directly.
- Store all times as `timestamptz` (UTC). Compute "today" and day boundaries in the user's timezone from `planner_preferences`, never from the server's timezone.
- No personal constants in code. Work hours, goal targets, block sizes, and timezone live in `planner_preferences`.
- All user-facing names live in `src/lib/brand.ts`, so renaming the product or a module touches one file.
- Planner tables are prefixed `planner_`. Never modify `applications`, `events`, `url_snapshots`, or `user_watchlist`.
- Server code validates everything (Zod). Never trust the client. Secrets and the service role key never reach the browser.
- Writes that move, postpone, drop, or complete things are appended to `planner_changes`.
- `POST /api/planner/capture` is write-only, bearer-token authenticated (constant-time compare, checked before the body is read), size-limited, rate-limited from the database, and writes one inbox row for one fixed user. Keep it that way; see `docs/daypilot/capture-endpoint.md`.
- `POST /api/planner/calendar-sync` authenticates with a per-user token stored only as a SHA-256 hash (`planner_integrations`), replaces only that user's `apple`-source events inside the window it is sent, and returns counts only. Keep it that way; see `docs/daypilot/calendar-sync.md`.
- No LLM calls in phase 1. Next-phase scheduler spec: `docs/daypilot/engine-spec.md`.

## Working agreements

- Do not start a next step, or touch the remote Supabase project, without explicit user approval.
- Do not add a `Co-Authored-By: Claude` trailer to commits or PRs.
- Commit only when asked, and only the files you changed.
- Mockups, screenshots, and demo pages use fictional data; remove temporary preview routes when done.
