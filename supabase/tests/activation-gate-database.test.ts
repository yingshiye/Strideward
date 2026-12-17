/**
 * Real-database verification that invite-only holds below the UI (supabase/migrations/20261216110000_gate_data_on_activation.sql):
 * an account that has not redeemed an invite can neither read nor write user data through the API, and the
 * owner-privileged functions refuse it too; once it redeems a code, everything works; users stay separated.
 *
 * Fictional data only. NOT part of `npm test`: it needs a running local Supabase stack. Run:
 *
 *   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=<local anon key> \
 *   SUPABASE_SERVICE_ROLE_KEY=<local service role key, used ONLY to provision test users> \
 *   npx tsx supabase/tests/activation-gate-database.test.ts
 */
import { setInviteRequired } from "./access-switch";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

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

const refused = (r: { error: { message?: string } | null }) => !!r.error;
const notActivated = (r: { error: { message?: string } | null }) => /not activated/i.test(r.error?.message ?? "");

async function main() {
  const admin = createClient(URL!, SERVICE_ROLE_KEY!);
  // These tests are about the invite gate, so it must be on while they run (it is off by default).
  const previousSetting = await setInviteRequired(admin, true);
  const stamp = Date.now();
  const stranger = await makeUser(admin, `gate-stranger-${stamp}@example.test`);
  const member = await makeUser(admin, `gate-member-${stamp}@example.test`);
  const cleanup = [stranger.id, member.id];
  await admin.from("account_activation").insert({ user_id: member.id });

  try {
    // 1. The member works normally, and the stranger's own rows (planted by the service role) stay invisible to them.
    const app = await member.client.from("applications").insert({ user_id: member.id, company: "Northwind", role: "Data Intern" }).select("id").single();
    check("an activated account can create and read its own data", !app.error && ((await member.client.from("applications").select("id")).data ?? []).length === 1, app.error?.message);
    const planted = await admin.from("applications").insert({ user_id: stranger.id, company: "Planted Co", role: "Intern" }).select("id").single();
    check("(setup) a row exists for the not-yet-activated account", !planted.error);

    // 2. A stranger (signed up, no invite) is locked out of the tables.
    check("cannot read their own existing rows", ((await stranger.client.from("applications").select("id")).data ?? []).length === 0);
    check("cannot insert an application", refused(await stranger.client.from("applications").insert({ user_id: stranger.id, company: "X", role: "Y" })));
    check("cannot update a row of theirs", ((await stranger.client.from("applications").update({ company: "Hacked" }).eq("id", planted.data!.id).select()).data ?? []).length === 0);
    check("cannot delete a row of theirs", ((await stranger.client.from("applications").delete().eq("id", planted.data!.id).select()).data ?? []).length === 0);
    check("the row is untouched", (await admin.from("applications").select("company").eq("id", planted.data!.id).single()).data?.company === "Planted Co");
    // Each insert below must work for the activated member (so a refusal for the stranger is the policy's doing,
    // not a missing column) and be refused for the stranger.
    const inserts: [string, (id: string) => Record<string, unknown>][] = [
      ["user_watchlist", (id) => ({ user_id: id, url: "https://jobs.example.com/x", company: "x" })],
      ["planner_tasks", (id) => ({ user_id: id, title: "x" })],
      ["planner_integrations", (id) => ({ user_id: id, kind: "calendar_sync", token_hash: `${id}`.replace(/-/g, "").padEnd(64, "a") })],
      ["referral_contacts", (id) => ({ user_id: id, full_name: "x" })],
      ["study_task_progress", (id) => ({ user_id: id, task_id: "two-sum" })],
      ["agent_runs", (id) => ({ user_id: id })],
    ];
    for (const [table, row] of inserts) {
      const ok = await member.client.from(table as never).insert(row(member.id) as never);
      check(`(control) an activated account can insert into ${table}`, !ok.error, ok.error?.message);
      check(`a not-activated account cannot insert into ${table}`, refused(await stranger.client.from(table as never).insert(row(stranger.id) as never)));
    }

    // 3. Owner-privileged functions refuse them too (these bypass RLS, so they check on their own).
    const dummy = "00000000-0000-4000-8000-000000000000";
    const calls: [string, Record<string, unknown>][] = [
      ["create_resume", { p_name: "x", p_target_company: null, p_target_role: null }],
      ["duplicate_resume", { p_source_resume_id: dummy, p_new_name: "x" }],
      ["update_resume_metadata", { p_resume_id: dummy, p_expected_revision: 1, p_name: "x", p_target_company: null, p_target_role: null }],
      ["create_section", { p_resume_id: dummy, p_expected_revision: 1, p_title: "x", p_layout_kind: "entries" }],
      ["delete_resume", { p_resume_id: dummy, p_expected_revision: 1 }],
      ["set_application_resume_version", { p_application_id: dummy, p_resume_version_id: dummy, p_confirm_replace: false }],
    ];
    for (const [fn, args] of calls) check(`${fn} refuses a not-activated account`, notActivated(await stranger.client.rpc(fn, args)), (await stranger.client.rpc(fn, args)).error?.message);
    const made = await member.client.rpc("create_resume", { p_name: "Member resume", p_target_company: null, p_target_role: null });
    check("…and works for an activated one", !made.error, made.error?.message);

    // 4. Redeeming a code switches everything on, immediately.
    await admin.from("account_activation").insert({ user_id: member.id }).then(() => undefined, () => undefined);
    const code = await member.client.rpc("create_invite_code");
    const value = (code.data as { code?: string } | null)?.code ?? "";
    check("(setup) the member makes a code", value.length === 8, JSON.stringify(code.error));
    const redeem = await stranger.client.rpc("redeem_invite_code", { p_code: value });
    check("the stranger redeems it", (redeem.data as { ok?: boolean } | null)?.ok === true, redeem.error?.message);
    check("…and now sees their rows", ((await stranger.client.from("applications").select("id")).data ?? []).length === 1);
    check("…and can write", !(await stranger.client.from("applications").insert({ user_id: stranger.id, company: "Now Ok", role: "Intern" })).error);
    check("…and can use resume functions", !(await stranger.client.rpc("create_resume", { p_name: "Mine", p_target_company: null, p_target_role: null })).error);
    check("users still can't see each other's rows", ((await member.client.from("applications").select("company")).data ?? []).every((r) => r.company === "Northwind"));

    // 5a. The switch: with invites off a new account is activated at sign-up; with invites on it is not.
    await setInviteRequired(admin, false);
    const open1 = await makeUser(admin, `gate-open-${stamp}@example.test`);
    cleanup.push(open1.id);
    check("invites off: a new account is activated at sign-up", (await open1.client.rpc("is_activated")).data === true);
    check("invites off: it can create data straight away", !(await open1.client.from("applications").insert({ user_id: open1.id, company: "Open Co", role: "Intern" })).error);
    await setInviteRequired(admin, true);
    const closed1 = await makeUser(admin, `gate-closed-${stamp}@example.test`);
    cleanup.push(closed1.id);
    check("invites on: a new account is not activated", (await closed1.client.rpc("is_activated")).data === false);
    check("turning invites on does not lock out accounts made while they were off", (await open1.client.rpc("is_activated")).data === true);
    check("users cannot change the switch", refused(await member.client.from("access_settings").update({ invite_required: false }).eq("id", true)) || (await admin.from("access_settings").select("invite_required").single()).data?.invite_required === true);

    // 5. Functions meant for the server or for everyone.
    const anon = createClient(URL!, ANON_KEY!);
    check("signed-out callers still can't reach the data", ((await anon.from("applications").select("id")).data ?? []).length === 0);
    check("the status helper works for a signed-in user", (await member.client.rpc("is_activated")).data === true);
    check("a signed-in user cannot call reserve_ai_budget", refused(await member.client.rpc("reserve_ai_budget", { p_user_id: member.id, p_feature: "referral_profile" })));
    check("the service role can", !(await admin.rpc("reserve_ai_budget", { p_user_id: member.id, p_feature: "referral_profile" })).error);
  } finally {
    await setInviteRequired(admin, previousSetting);
    // Several of these tables reference the user without cascading, so remove the test rows first.
    for (const id of cleanup) {
      for (const t of ["user_watchlist", "planner_tasks", "planner_integrations", "referral_contacts", "study_task_progress", "agent_runs", "applications", "resumes"]) {
        await admin.from(t).delete().eq("user_id", id);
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
