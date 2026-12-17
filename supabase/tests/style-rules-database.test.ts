/**
 * Real-database verification for referral_style_rules: RLS per user, the text/kind/status/evidence constraints, the
 * case-insensitive uniqueness, the updated_at trigger, and deleting a user.
 *
 * Fictional data only. NOT part of `npm test`: it needs a running local Supabase stack. Run:
 *
 *   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=<local anon key> \
 *   SUPABASE_SERVICE_ROLE_KEY=<local service role key, used ONLY to provision test users> \
 *   npx tsx supabase/tests/style-rules-database.test.ts
 */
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
  // Accounts must be activated (invite redeemed) to touch user data; these tests are about something else.
  await admin.from("account_activation").insert({ user_id: data.user!.id });
  const client = createClient(URL!, ANON_KEY!);
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error) throw new Error(`signIn failed: ${signIn.error.message}`);
  return { id: data.user!.id, client };
}

async function main() {
  const admin = createClient(URL!, SERVICE_ROLE_KEY!);
  const stamp = Date.now();
  const a = await makeUser(admin, `rules-a-${stamp}@example.test`);
  const b = await makeUser(admin, `rules-b-${stamp}@example.test`);
  const cleanup = [a.id, b.id];
  const T = "referral_style_rules";

  try {
    // 1. Insert and defaults.
    const first = await a.client.from(T).insert({ user_id: a.id, text: "Keep follow-ups to two short sentences.", kind: "follow_up", evidence_count: 4 }).select("id,status,created_at,updated_at").single();
    check("a rule can be inserted and defaults to suggested", !first.error && first.data?.status === "suggested", first.error?.message);
    const ruleId = first.data!.id;

    // 2. RLS: B cannot see, change, delete or write as A.
    check("another user cannot read the rule", ((await b.client.from(T).select("id").eq("id", ruleId)).data ?? []).length === 0);
    const bUpdate = await b.client.from(T).update({ status: "on" }).eq("id", ruleId).select("id");
    check("another user cannot update the rule", (bUpdate.data ?? []).length === 0);
    const bDelete = await b.client.from(T).delete().eq("id", ruleId).select("id");
    check("another user cannot delete the rule", (bDelete.data ?? []).length === 0);
    const forged = await b.client.from(T).insert({ user_id: a.id, text: "Forged rule for someone else" });
    check("a user cannot insert a rule as someone else", !!forged.error);

    // 3. Constraints.
    check("text shorter than 3 characters is refused", !!(await a.client.from(T).insert({ user_id: a.id, text: " a " })).error);
    check("text longer than 200 characters is refused", !!(await a.client.from(T).insert({ user_id: a.id, text: "x".repeat(201) })).error);
    check("an unknown kind is refused", !!(await a.client.from(T).insert({ user_id: a.id, text: "A rule with a bad kind", kind: "poem" })).error);
    check("an unknown status is refused", !!(await a.client.from(T).insert({ user_id: a.id, text: "A rule with a bad status", status: "maybe" })).error);
    check("negative evidence is refused", !!(await a.client.from(T).insert({ user_id: a.id, text: "A rule with bad evidence", evidence_count: -1 })).error);
    check("a rule for every kind (null) is allowed", !(await a.client.from(T).insert({ user_id: a.id, text: "Never open with a compliment.", kind: null, status: "on" })).error);

    // 4. Uniqueness ignores case and surrounding spaces, and is per user.
    const dup = await a.client.from(T).insert({ user_id: a.id, text: "  KEEP follow-ups to two short sentences.  " });
    check("the same rule can't be added twice (case and spaces ignored)", dup.error?.code === "23505", dup.error?.code);
    check("another user may have the same rule", !(await b.client.from(T).insert({ user_id: b.id, text: "Keep follow-ups to two short sentences." })).error);

    // 5. Turning a rule on updates updated_at.
    await new Promise((r) => setTimeout(r, 20));
    const on = await a.client.from(T).update({ status: "on" }).eq("id", ruleId).select("status,updated_at").single();
    check("the owner can turn a rule on", on.data?.status === "on", on.error?.message);
    check("updated_at moves on update", !!on.data && new Date(on.data.updated_at) > new Date(first.data!.updated_at));

    // 6. Delete, then deleting a user deletes their rules.
    const del = await a.client.from(T).delete().eq("id", ruleId).select("id");
    check("the owner can delete a rule", (del.data ?? []).length === 1, del.error?.message);
    const gone = await admin.auth.admin.deleteUser(b.id);
    const left = await admin.from(T).select("id").eq("user_id", b.id);
    check("deleting a user deletes their rules", !gone.error && (left.data ?? []).length === 0, gone.error?.message);
  } finally {
    for (const id of cleanup) await admin.auth.admin.deleteUser(id).catch(() => {});
  }
  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
