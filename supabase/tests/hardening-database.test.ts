/**
 * Real-database checks for the review follow-ups (migration 20261216140000_harden_ledgers_and_limits.sql):
 * users cannot write or delete the call traces and agent runs that feed the agent's limits, a not-activated
 * account cannot read the AI ledger or revoke codes, and the watchlist is capped per account.
 *
 *   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=<local anon key> SUPABASE_SERVICE_ROLE_KEY=<local key> \
 *   npx tsx supabase/tests/hardening-database.test.ts
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { setInviteRequired } from "./access-switch";

const URL = process.env.SUPABASE_URL;
const ANON_KEY = process.env.SUPABASE_ANON_KEY;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL || !ANON_KEY || !SERVICE_ROLE_KEY) {
  console.error("Missing SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}
if (!/(127\.0\.0\.1|localhost)/.test(URL)) {
  console.error("Refusing to run against a non-local Supabase URL");
  process.exit(1);
}

let failures = 0;
function check(name: string, pass: boolean, detail?: string) {
  if (!pass) failures++;
  console.log(`${pass ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
}

async function makeUser(admin: SupabaseClient, email: string) {
  const password = `pw-${Math.random().toString(36).slice(2)}-Aa1!`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`createUser failed: ${error.message}`);
  const client = createClient(URL!, ANON_KEY!);
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error) throw new Error(`signIn failed: ${signIn.error.message}`);
  return { id: data.user!.id, client };
}

const blocked = (r: { error: unknown; data: unknown }) => !!r.error || (Array.isArray(r.data) && r.data.length === 0);

async function main() {
  const admin = createClient(URL!, SERVICE_ROLE_KEY!);
  const previous = await setInviteRequired(admin, true);
  const stamp = Date.now();
  const member = await makeUser(admin, `gate-hard-member-${stamp}@example.test`);
  const stranger = await makeUser(admin, `gate-hard-stranger-${stamp}@example.test`);
  const ids = [member.id, stranger.id];
  await admin.from("account_activation").insert({ user_id: member.id, invite_quota: 2 });

  try {
    // Ledgers: the server writes, users only read.
    const trace = await admin.from("ai_calls").insert({ user_id: member.id, feature: "referral_agent", model: "m", outcome: "ok", latency_ms: 1, prompt_chars: 1, total_tokens: 10 } as never).select("id").single();
    check("(setup) the server can write a call trace", !trace.error, trace.error?.message);
    check("a user cannot write a call trace", !!(await member.client.from("ai_calls").insert({ user_id: member.id, feature: "referral_agent", model: "m", outcome: "ok", latency_ms: 1, prompt_chars: 1, total_tokens: 1 } as never)).error);
    check("a user cannot delete their call traces", blocked(await member.client.from("ai_calls").delete().eq("user_id", member.id).select()));
    check("…and the trace is still there", ((await admin.from("ai_calls").select("id").eq("user_id", member.id)).data ?? []).length === 1);
    check("a user can still read their own traces", ((await member.client.from("ai_calls").select("id")).data ?? []).length === 1);

    // AI ledger and invite codes for an account that is not activated.
    await admin.from("ai_usage").insert({ user_id: stranger.id, feature: "referral_profile", cost: 1 });
    check("a not-activated account cannot read the AI ledger", ((await stranger.client.from("ai_usage").select("id")).data ?? []).length === 0);
    await admin.from("ai_usage").insert({ user_id: member.id, feature: "referral_profile", cost: 1 });
    check("an activated account can", ((await member.client.from("ai_usage").select("id")).data ?? []).length === 1);
    const made = await member.client.rpc("create_invite_code");
    const codeId = (await admin.from("invite_codes").select("id").eq("created_by", member.id).single()).data?.id;
    check("(setup) the member has a code", !!codeId, JSON.stringify(made.error));
    check("a not-activated account cannot revoke codes", !!(await stranger.client.rpc("revoke_invite_code", { p_id: codeId })).error);
    check("an activated account can revoke its own", (await member.client.rpc("revoke_invite_code", { p_id: codeId })).data === true);

    // Watchlist cap.
    const rows = Array.from({ length: 50 }, (_, i) => ({ user_id: member.id, url: `https://jobs.example.com/${i}`, company: "x" }));
    check("up to 50 watchlist pages are allowed", !(await admin.from("user_watchlist").insert(rows)).error);
    const over = await member.client.from("user_watchlist").insert({ user_id: member.id, url: "https://jobs.example.com/51", company: "x" });
    check("the 51st is refused with a clear message", !!over.error && /full/i.test(over.error.message), over.error?.message);
    check("another account is not affected", !(await admin.from("user_watchlist").insert({ user_id: stranger.id, url: "https://jobs.example.com/a", company: "x" })).error);
  } finally {
    await setInviteRequired(admin, previous);
    for (const id of ids) {
      for (const t of ["user_watchlist", "ai_calls", "ai_usage", "invite_codes", "applications", "resumes"]) {
        await admin.from(t).delete().eq(t === "invite_codes" ? "created_by" : "user_id", id);
      }
      await admin.auth.admin.deleteUser(id).catch(() => {});
    }
  }
  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
