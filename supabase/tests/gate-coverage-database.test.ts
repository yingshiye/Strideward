/**
 * Guard for the invite-only gate: every table that holds a user's data must have the restrictive "activated_only"
 * policy, and every SECURITY DEFINER function a signed-in user can call must start by requiring activation, unless
 * it is on the short allow-lists below (with the reason). A new table or function that forgets fails here.
 *
 * Reads the catalog of the LOCAL database directly. NOT part of `npm test`: it needs a running local Supabase stack.
 *
 *   npx tsx supabase/tests/gate-coverage-database.test.ts          (uses postgresql://postgres:postgres@127.0.0.1:54322/postgres)
 */
import { Client } from "pg";

const DB = process.env.LOCAL_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
if (!/(127\.0\.0\.1|localhost)/.test(DB)) {
  console.error("Refusing to run against a non-local database");
  process.exit(1);
}

// Tables with a user_id that are deliberately not gated.
const TABLES_NOT_GATED: Record<string, string> = {
  account_activation: "how the gate itself is read; users may read only their own row",
  ai_usage: "read-only for users (their own usage); no write policy exists",
  invite_attempts: "no grants for users at all",
  access_settings: "global setting, no grants for users",
};
// Definer functions a signed-in (or signed-out) user may call without being activated.
const FUNCTIONS_NOT_GUARDED: Record<string, string> = {
  redeem_invite_code: "this is how an account becomes activated",
  create_invite_code: "checks activation itself and answers not_activated",
  list_my_invites: "returns an empty list for a not-activated account",
  revoke_invite_code: "only touches the caller's own codes",
  get_public_prep_share: "public by design (token)",
  get_public_progress_share: "public by design (token)",
  is_activated: "the check itself",
  require_activated: "the guard itself",
};

let failures = 0;
function check(name: string, pass: boolean, detail?: string) {
  if (!pass) failures++;
  console.log(`${pass ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
}

async function main() {
  const db = new Client({ connectionString: DB });
  await db.connect();
  try {
    const tables = (
      await db.query<{ t: string; gated: boolean }>(`
        select c.relname as t,
               exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.policyname = 'activated_only' and p.permissive = 'RESTRICTIVE') as gated
          from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relkind = 'r'
           and exists (select 1 from information_schema.columns k where k.table_schema = 'public' and k.table_name = c.relname and k.column_name = 'user_id')
         order by 1`)
    ).rows;
    check("there are tables to check", tables.length > 20, String(tables.length));
    for (const { t, gated } of tables) {
      const reason = TABLES_NOT_GATED[t];
      check(`table ${t} ${reason ? `is allowed to be ungated (${reason})` : "has a restrictive activated_only policy"}`, reason ? true : gated);
    }

    const fns = (
      await db.query<{ name: string; guarded: boolean }>(`
        select p.proname as name, pg_get_functiondef(p.oid) like '%require_activated()%' as guarded
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.prosecdef
           and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))
         order by 1`)
    ).rows;
    check("there are functions to check", fns.length > 20, String(fns.length));
    for (const { name, guarded } of fns) {
      const reason = FUNCTIONS_NOT_GUARDED[name];
      check(`function ${name} ${reason ? `is allowed to be unguarded (${reason})` : "requires activation"}`, reason ? true : guarded);
    }

    const reserve = (
      await db.query<{ authenticated: boolean; anon: boolean; service: boolean }>(`
        select has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
               has_function_privilege('anon', p.oid, 'execute') as anon,
               has_function_privilege('service_role', p.oid, 'execute') as service
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'reserve_ai_budget'`)
    ).rows;
    check("reserve_ai_budget exists once and only the service role can run it", reserve.length === 1 && !reserve[0].authenticated && !reserve[0].anon && reserve[0].service);
  } finally {
    await db.end();
  }
  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
