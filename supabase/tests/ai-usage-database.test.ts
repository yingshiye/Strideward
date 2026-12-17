/**
 * Real-database verification for the AI spend ledger (supabase/migrations/20261216090000_create_ai_usage.sql):
 * users can read but not write or delete their usage or change the policy, reserve_ai_budget() enforces the
 * per-minute, per-day, per-user and global limits from the policy tables, halves the daily limits for new accounts,
 * never lets parallel callers exceed the global cap, refuses unknown features, and can be called only by the
 * server (service role), never by a signed-in or signed-out client.
 * It changes ai_budget_policy / ai_budget_settings with the service role and puts them back at the end.
 *
 * Fictional data only. NOT part of `npm test`: it needs a running local Supabase stack. Run:
 *
 *   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=<local anon key> \
 *   SUPABASE_SERVICE_ROLE_KEY=<local service role key, used ONLY to provision test users> \
 *   npx tsx supabase/tests/ai-usage-database.test.ts
 */
import { setInviteRequired } from "./access-switch";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { AI_FEATURES } from "../../src/lib/ai/server/budget";

const URL = process.env.SUPABASE_URL;
const ANON_KEY = process.env.SUPABASE_ANON_KEY;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL || !ANON_KEY || !SERVICE_ROLE_KEY) {
  console.error("Missing SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}
// Fail closed: never run against a hosted project.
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

type Decision = { allowed: boolean; reason?: string; retry_after_sec?: number };
// The server reserves on behalf of a user it has authenticated, with the service role. Users cannot call this.
let adminClient: SupabaseClient;
async function reserve(userId: string, feature: string) {
  const { data, error } = await adminClient.rpc("reserve_ai_budget", { p_user_id: userId, p_feature: feature });
  return { d: data as Decision | null, error };
}

async function main() {
  const admin = createClient(URL!, SERVICE_ROLE_KEY!);
  // These tests are about the invite gate, so it must be on while they run (it is off by default).
  const previousSetting = await setInviteRequired(admin, true);
  adminClient = admin;
  const stamp = Date.now();
  const a = await makeUser(admin, `usage-a-${stamp}@example.test`);
  const b = await makeUser(admin, `usage-b-${stamp}@example.test`);
  const cleanup = [a.id, b.id];
  // Accounts must be activated (invite redeemed) to use AI; activate A and B here, and test an inactive one below.
  await admin.from("account_activation").insert([{ user_id: a.id }, { user_id: b.id }]);

  const policy0 = (await admin.from("ai_budget_policy").select("*")).data ?? [];
  const settings0 = (await admin.from("ai_budget_settings").select("*")).data?.[0];
  if (!settings0 || policy0.length === 0) throw new Error("policy tables are empty");
  const setSettings = (o: Record<string, number>) => admin.from("ai_budget_settings").update(o).eq("id", true);
  const setPolicy = (feature: string, o: Record<string, number>) => admin.from("ai_budget_policy").update(o).eq("feature", feature);
  const usedBy = async (id: string, feature?: string) => {
    let q = admin.from("ai_usage").select("cost").eq("user_id", id);
    if (feature) q = q.eq("feature", feature);
    return (await q).data?.reduce((n, r) => n + r.cost, 0) ?? 0;
  };
  const wipe = () => admin.from("ai_usage").delete().in("user_id", [a.id, b.id]);

  try {
    // Quiet baseline for the checks below: generous limits, established accounts.
    await setSettings({ user_daily_budget: 100_000_000, global_daily_budget: 100_000_000_000, new_user_days: 0 });
    for (const p of policy0) await setPolicy(p.feature, { per_minute: 1000, per_day: 1000 });

    // 0. Every feature the app names is in the policy table.
    const named = policy0.map((p) => p.feature).sort();
    check("the app's feature list matches the policy rows", JSON.stringify(named) === JSON.stringify([...AI_FEATURES].sort()), named.join());

    // 1. Reserving records a row, at the policy's cost, that the user can read.
    const cost = policy0.find((p) => p.feature === "referral_draft")!.cost;
    const ok = await reserve(a.id, "referral_draft");
    check("a reservation inside the limits is allowed", ok.d?.allowed === true, ok.error?.message);
    const rows = await a.client.from("ai_usage").select("feature,cost,user_id");
    check("A reads their own usage row, charged at the policy cost", rows.data?.length === 1 && rows.data[0].feature === "referral_draft" && rows.data[0].cost === cost && rows.data[0].user_id === a.id);
    check("B cannot see A's usage", ((await b.client.from("ai_usage").select("id")).data ?? []).length === 0);

    // 2. A user cannot write, change or remove ledger rows, or touch the policy.
    check("A cannot insert a usage row", !!(await a.client.from("ai_usage").insert({ user_id: a.id, feature: "x", cost: 1 })).error);
    check("B cannot insert a usage row for A", !!(await b.client.from("ai_usage").insert({ user_id: a.id, feature: "x", cost: 1 })).error);
    const upd = await a.client.from("ai_usage").update({ cost: 1 }).eq("user_id", a.id).select();
    check("A cannot lower a cost", !!upd.error || (upd.data ?? []).length === 0);
    const del = await a.client.from("ai_usage").delete().eq("user_id", a.id).select();
    check("A cannot delete usage", !!del.error || (del.data ?? []).length === 0);
    check("the row is still there after those attempts", (await usedBy(a.id)) === cost);
    const readPolicy = await a.client.from("ai_budget_policy").select("*");
    check("A cannot read the policy", !!readPolicy.error || (readPolicy.data ?? []).length === 0);
    const writePolicy = await a.client.from("ai_budget_policy").update({ per_day: 100000 }).eq("feature", "referral_draft").select();
    check("A cannot change the policy", !!writePolicy.error || (writePolicy.data ?? []).length === 0);
    const writeSettings = await a.client.from("ai_budget_settings").update({ global_daily_budget: 1 }).eq("id", true).select();
    check("A cannot change the settings", !!writeSettings.error || (writeSettings.data ?? []).length === 0);
    check("the policy and settings are unchanged", (await admin.from("ai_budget_settings").select("user_daily_budget")).data?.[0].user_daily_budget === 100_000_000);

    // 3. Per-minute limit, per feature.
    await wipe();
    await setPolicy("referral_agent", { per_minute: 2 });
    check("1st call under a 2-per-minute limit passes", (await reserve(a.id, "referral_agent")).d?.allowed === true);
    check("2nd call passes", (await reserve(a.id, "referral_agent")).d?.allowed === true);
    const third = await reserve(a.id, "referral_agent");
    check("3rd call is refused with rate_minute and a 60s hint", third.d?.allowed === false && third.d.reason === "rate_minute" && third.d.retry_after_sec === 60);
    check("the refusal did not record a row", (await usedBy(a.id, "referral_agent")) === 2 * policy0.find((p) => p.feature === "referral_agent")!.cost);
    check("another feature is not affected", (await reserve(a.id, "referral_profile")).d?.allowed === true);
    check("another user is not affected", (await reserve(b.id, "referral_agent")).d?.allowed === true);

    // 4. Per-day limit and the new-account halving.
    await wipe();
    await setPolicy("referral_agent", { per_minute: 100, per_day: 4 });
    for (let i = 0; i < 3; i++) await reserve(a.id, "referral_agent");
    check("an established account gets the full daily limit (4th of 4)", (await reserve(a.id, "referral_agent")).d?.allowed === true);
    const fifth = await reserve(a.id, "referral_agent");
    check("the 5th is refused as rate_day", fifth.d?.allowed === false && fifth.d.reason === "rate_day" && fifth.d.retry_after_sec === 3600);
    await setSettings({ new_user_days: 7 });
    await reserve(b.id, "referral_agent");
    await reserve(b.id, "referral_agent");
    const halved = await reserve(b.id, "referral_agent");
    check("a new account gets half the daily limit: the 3rd of 4 is refused", halved.d?.allowed === false && halved.d.reason === "rate_day");
    await setSettings({ new_user_days: 0 });

    // 5. Per-user daily budget across all features.
    await wipe();
    const draftCost = policy0.find((p) => p.feature === "referral_draft")!.cost;
    await setSettings({ user_daily_budget: 2 * draftCost });
    check("1st draft fits the user's budget", (await reserve(a.id, "referral_draft")).d?.allowed === true);
    check("2nd draft exactly fills it", (await reserve(a.id, "referral_draft")).d?.allowed === true);
    const over = await reserve(a.id, "extract_job");
    check("the next call, of any feature, is refused as budget", over.d?.allowed === false && over.d.reason === "budget");
    await setSettings({ user_daily_budget: 100_000_000 });

    // 6. Global budget counts every user's spend, and the answer reveals no one's numbers.
    await wipe();
    const profileCost = policy0.find((p) => p.feature === "referral_profile")!.cost;
    const everyone = (await admin.from("ai_usage").select("cost").gte("created_at", new Date(Date.now() - 86_400_000).toISOString())).data?.reduce((n, r) => n + r.cost, 0) ?? 0;
    await setSettings({ global_daily_budget: everyone + 2 * profileCost });
    check("A uses part of the global budget", (await reserve(a.id, "referral_profile")).d?.allowed === true);
    check("B uses the rest", (await reserve(b.id, "referral_profile")).d?.allowed === true);
    const g = await reserve(a.id, "referral_profile");
    check("when everyone's spend is at the cap, a call is refused as global", g.d?.allowed === false && g.d.reason === "global" && Object.keys(g.d).sort().join() === "allowed,reason,retry_after_sec");

    // 7. Parallel callers cannot slip past the global cap together.
    await wipe();
    const now = (await admin.from("ai_usage").select("cost").gte("created_at", new Date(Date.now() - 86_400_000).toISOString())).data?.reduce((n, r) => n + r.cost, 0) ?? 0;
    await setSettings({ global_daily_budget: now + 3 * profileCost });
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => reserve(i % 2 === 0 ? a.id : b.id, "referral_profile")));
    const allowed = results.filter((r) => r.d?.allowed).length;
    check("12 parallel calls from two users with room for 3: exactly 3 pass", allowed === 3, `allowed=${allowed}`);
    await setSettings({ global_daily_budget: 100_000_000_000 });

    // 8. Unknown features, signed-out callers, and nothing about the caller's own numbers is accepted.
    check("an unknown feature is refused", !!(await reserve(a.id, "made_up")).error);
    check("an empty feature is refused", !!(await reserve(a.id, "")).error);
    const direct = await a.client.rpc("reserve_ai_budget", { p_user_id: a.id, p_feature: "referral_profile" });
    check("a signed-in user cannot call reserve_ai_budget themselves", !!direct.error);
    const anon = createClient(URL!, ANON_KEY!);
    check("a signed-out caller cannot call it either", !!(await anon.rpc("reserve_ai_budget", { p_user_id: a.id, p_feature: "referral_profile" })).error);
    check("a call with no user is refused", !!(await adminClient.rpc("reserve_ai_budget", { p_user_id: null as never, p_feature: "referral_profile" })).error);
    const c = await makeUser(admin, `usage-c-${stamp}@example.test`);
    cleanup.push(c.id);
    const inactive = await reserve(c.id, "referral_profile");
    check("an account that has not redeemed an invite is refused as inactive", inactive.d?.allowed === false && inactive.d.reason === "inactive");
    check("the refusal recorded nothing", (await usedBy(c.id)) === 0);
    check("a signed-out caller cannot read usage", ((await anon.from("ai_usage").select("id")).data ?? []).length === 0);

    // 9. Deleting a user deletes their usage.
    await reserve(b.id, "referral_profile");
    const gone = await admin.auth.admin.deleteUser(b.id);
    check("deleting a user deletes their usage", !gone.error && ((await admin.from("ai_usage").select("id").eq("user_id", b.id)).data ?? []).length === 0, gone.error?.message);
  } finally {
    await setInviteRequired(admin, previousSetting);
    await admin.from("ai_budget_settings").update({ user_daily_budget: settings0.user_daily_budget, global_daily_budget: settings0.global_daily_budget, new_user_days: settings0.new_user_days }).eq("id", true);
    for (const p of policy0) await admin.from("ai_budget_policy").update({ cost: p.cost, per_minute: p.per_minute, per_day: p.per_day }).eq("feature", p.feature);
    for (const id of cleanup) await admin.auth.admin.deleteUser(id).catch(() => {});
  }
  const restored = (await admin.from("ai_budget_settings").select("*")).data?.[0];
  check("the settings were put back", JSON.stringify(restored) === JSON.stringify(settings0));
  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
